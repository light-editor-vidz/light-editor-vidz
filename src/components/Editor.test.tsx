import { render, screen, fireEvent, act, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { ask, open } from "@tauri-apps/plugin-dialog";
import { listAssets, loadProject, newProject, pickTextFile, saveProject, takeProjectRecovery } from "../lib/commands";
import { createTitleElement, createVideoElement } from "../lib/elements";
import type { Project } from "../bindings/Project";
import type { Composition } from "../bindings/Composition";
import type { Element } from "../bindings/Element";
import type { AudioTrack } from "../bindings/AudioTrack";
import Editor from "./Editor";
import { inertBridge } from "../lib/menuBridge";
import { preloadMedia } from "../lib/mediaCache";
import { reportMediaDuration } from "../lib/mediaDurations";

/** What the menu bar would trigger: the actions the editor registered. */
const menu = () => inertBridge.actions.current;

vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(), save: vi.fn(), ask: vi.fn() }));
vi.mock("@tauri-apps/api/app", () => ({ getVersion: vi.fn(() => Promise.resolve("1.2.3")) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(() => Promise.resolve(() => {})) }));
vi.mock("@tauri-apps/plugin-updater", () => ({ check: vi.fn(() => Promise.resolve(null)) }));
vi.mock("@tauri-apps/plugin-process", () => ({ relaunch: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn(), revealItemInDir: vi.fn() }));
vi.mock("../lib/commands", () => ({
  loadProject: vi.fn(),
  takeProjectRecovery: vi.fn(() => Promise.resolve(false)),
  saveProject: vi.fn(),
  newProject: vi.fn(),
  pickTextFile: vi.fn(),
  exportProject: vi.fn(),
  cancelExport: vi.fn(),
  EXPORT_CANCELLED: "export-cancelled",
  deleteAsset: vi.fn(),
  listAssets: vi.fn(),
  importAsset: vi.fn(),
  searchStockAssets: vi.fn(() => Promise.resolve({ results: [], errors: [], providers: [] })),
  importStockAsset: vi.fn(),
}));
vi.mock("../lib/settings", () => ({
  loadApiKeys: vi.fn(() => Promise.resolve({})),
  saveApiKeys: vi.fn(() => Promise.resolve()),
}));
vi.mock("../lib/mediaCache", () => ({
  acquireMediaObjectUrl: () => ({ promise: Promise.resolve("blob:a"), release: () => {} }),
  preloadMedia: vi.fn(),
  dropIdleMedia: vi.fn(),
}));
vi.mock("../lib/assetUrl", () => ({
  assetUrl: (dir: string, path: string) => `asset://${dir}/${path}`,
  streamUrl: (dir: string, path: string) => `lvmedia://${dir}::${path}`,
}));

const mockOpen = vi.mocked(open);
const mockLoad = vi.mocked(loadProject);
const mockSave = vi.mocked(saveProject);
const mockNewProject = vi.mocked(newProject);
const mockPickText = vi.mocked(pickTextFile);
const mockListAssets = vi.mocked(listAssets);

// ── Fixtures ────────────────────────────────────────────────────────────────

/** Élément texte aux valeurs par défaut (x:10, y:40, 80×20), avec un id stable. */
const el = (id: string, over: Partial<Element> = {}): Element =>
  ({ ...createTitleElement(), id, name: id, ...over }) as Element;

const comp = (over: Partial<Composition> = {}): Composition => ({
  id: "c1",
  name: "Scene 1",
  start_time: 0,
  duration: 10,
  elements: [],
  transition_in: null,
  transition_out: null,
  overlap_next: 0,
  ...over,
});

const track = (over: Partial<AudioTrack> = {}): AudioTrack => ({
  subtitles: null,
  duck_db: 0,
  id: "a1",
  name: "Music",
  src: "assets/audio/a.mp3",
  start_time: 0,
  duration: 8,
  volume: 1,
  audio_offset: 0,
  fade_in: 0,
  fade_out: 0,
  muted: false,
  solo: false,
  speed: 1,
  fade_curve: "linear",
  filter: null,
  ...over,
});

/** Deux scènes (10 s + 5 s) ; la première porte deux éléments texte. */
function makeProject(over: Partial<Project> = {}): Project {
  return {
    name: "Demo",
    width: 1920,
    height: 1080,
    fps: 30,
    duration: 15,
    compositions: [
      comp({ elements: [el("one"), el("two")] }),
      comp({ id: "c2", name: "Scene 2", start_time: 10, duration: 5 }),
    ],
    audio_tracks: [],
    ...over,
  };
}

// ── Helpers ─────────────────────────────────────────────────────────────────

async function renderEditor(project: Project = makeProject()) {
  mockLoad.mockResolvedValue(project);
  const onBack = vi.fn();
  const onOpenProject = vi.fn();
  const view = render(<Editor projectDir="/p" onBack={onBack} onOpenProject={onOpenProject} />);
  await act(async () => {});
  return { ...view, onBack, onOpenProject };
}

const key = (k: string, mods: Partial<KeyboardEventInit> = {}) => fireEvent.keyDown(window, { key: k, ...mods });

/** Force une sauvegarde (Ctrl+S) et renvoie le projet effectivement écrit — l'état interne
 * de l'éditeur n'est observable que par ce qu'il persiste. */
async function savedProject(): Promise<Project> {
  mockSave.mockClear();
  key("s", { ctrlKey: true });
  await act(async () => {});
  expect(mockSave).toHaveBeenCalledTimes(1);
  return mockSave.mock.calls[0][1] as Project;
}

const elementsOf = (p: Project, compId = "c1") => p.compositions.find((c) => c.id === compId)!.elements;

const timecode = () => document.querySelector(".playback-timecode")?.textContent;

const layerRow = (name: string) =>
  [...document.querySelectorAll(".layers-row")].find((row) => row.textContent?.includes(name))!;

/** Les scènes et les clips de la timeline réagissent au pointerdown, pas au click. */
const selectScene = (name: string) => fireEvent.pointerDown(screen.getByText(name));

beforeEach(() => {
  vi.clearAllMocks();
  mockSave.mockResolvedValue(undefined);
  mockOpen.mockResolvedValue(null);
  mockListAssets.mockResolvedValue([]);
});

afterEach(() => {
  vi.useRealTimers();
});

// ── Chargement ──────────────────────────────────────────────────────────────

describe("Editor — chargement du projet", () => {
  it("affiche le loader tant que le projet n'est pas arrivé", async () => {
    mockLoad.mockReturnValue(new Promise(() => {}));
    render(<Editor projectDir="/p" onBack={vi.fn()} onOpenProject={vi.fn()} />);

    expect(screen.getByText("Loading…")).toBeInTheDocument();
  });

  it("affiche l'erreur de chargement et permet de revenir en arrière", async () => {
    mockLoad.mockRejectedValue(new Error("disque illisible"));
    const onBack = vi.fn();
    render(<Editor projectDir="/p" onBack={onBack} onOpenProject={vi.fn()} />);

    expect(await screen.findByText(/disque illisible/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(onBack).toHaveBeenCalled();
  });

  it("prévient quand le projet a été rouvert depuis sa sauvegarde", async () => {
    vi.mocked(takeProjectRecovery).mockResolvedValueOnce(true);
    await renderEditor();

    expect(await screen.findByText(/previous version \(backup\) was opened/)).toBeInTheDocument();
  });

  it("répare silencieusement un projet sans aucune scène", async () => {
    await renderEditor(makeProject({ compositions: [], duration: 0 }));

    // Sans réparation, `resolveActiveComposition` renverrait null et l'éditeur
    // resterait bloqué sur « Loading… ».
    expect(screen.queryByText("Loading…")).not.toBeInTheDocument();
    expect(elementsOf(await savedProject(), (await savedProject()).compositions[0].id)).toEqual([]);
    expect((await savedProject()).compositions).toHaveLength(1);
  });

  it("marque un projet réparé comme non enregistré", async () => {
    vi.useFakeTimers();
    mockLoad.mockResolvedValue(makeProject({ compositions: [], duration: 0 }));
    render(<Editor projectDir="/p" onBack={vi.fn()} onOpenProject={vi.fn()} />);
    await act(async () => {});

    // La réparation seule doit déclencher la sauvegarde automatique.
    await act(async () => {
      vi.advanceTimersByTime(2500);
    });
    expect(mockSave).toHaveBeenCalledTimes(1);
  });

  it("recharge quand le dossier de projet change", async () => {
    const { rerender } = await renderEditor();
    expect(mockLoad).toHaveBeenCalledWith("/p");

    mockLoad.mockResolvedValue(makeProject({ name: "Autre" }));
    rerender(<Editor projectDir="/autre" onBack={vi.fn()} onOpenProject={vi.fn()} />);
    await act(async () => {});

    expect(mockLoad).toHaveBeenLastCalledWith("/autre");
    expect(screen.getByText("Autre")).toBeInTheDocument();
  });
});

// ── Sauvegarde ──────────────────────────────────────────────────────────────

describe("Editor — sauvegarde", () => {
  it("écrit le projet sur Ctrl+S", async () => {
    await renderEditor();

    key("s", { ctrlKey: true });
    await act(async () => {});

    expect(mockSave).toHaveBeenCalledWith("/p", expect.objectContaining({ name: "Demo" }));
  });

  it("accepte aussi Cmd+S", async () => {
    await renderEditor();

    key("S", { metaKey: true });
    await act(async () => {});

    expect(mockSave).toHaveBeenCalledTimes(1);
  });

  it("sauvegarde depuis le menu Fichier", async () => {
    await renderEditor();

    act(() => menu().save?.());
    await act(async () => {});

    expect(mockSave).toHaveBeenCalledTimes(1);
  });

  it("ne précharge pas les vidéos en mémoire (lecture par flux Range)", async () => {
    const video = { ...createVideoElement("assets/videos/clip.mp4", "clip"), id: "v1" } as Element;
    vi.mocked(preloadMedia).mockClear();
    await renderEditor(makeProject({ compositions: [comp({ elements: [el("one"), video] })] }));
    key("a", { ctrlKey: true });
    key("g", { ctrlKey: true });
    expect(preloadMedia).not.toHaveBeenCalled();
  });

  it("signale les modifications non enregistrées puis efface le témoin", async () => {
    await renderEditor();
    expect(screen.queryByLabelText("Unsaved changes (autosave pending)")).not.toBeInTheDocument();

    key("g", { ctrlKey: true }); // pas de sélection : aucune mutation
    expect(screen.queryByLabelText("Unsaved changes (autosave pending)")).not.toBeInTheDocument();

    key("a", { ctrlKey: true });
    key("g", { ctrlKey: true });
    expect(screen.getByLabelText("Unsaved changes (autosave pending)")).toBeInTheDocument();

    key("s", { ctrlKey: true });
    await act(async () => {});
    expect(screen.queryByLabelText("Unsaved changes (autosave pending)")).not.toBeInTheDocument();
  });

  it("remonte l'échec d'une sauvegarde manuelle", async () => {
    await renderEditor();
    mockSave.mockRejectedValue(new Error("disque plein"));

    key("s", { ctrlKey: true });

    expect(await screen.findByText(/disque plein/)).toBeInTheDocument();
  });

  it("garde l'éditeur affiché après un échec d'enregistrement et permet de réessayer", async () => {
    await renderEditor();
    key("a", { ctrlKey: true });
    key("Delete");
    mockSave.mockRejectedValueOnce(new Error("disque plein"));

    key("s", { ctrlKey: true });
    expect(await screen.findByText(/disque plein/)).toBeInTheDocument();
    // Les modifications non enregistrées restent à l'écran : aucun écran d'erreur ne les remplace.
    expect(document.querySelector(".editor-timeline")).toBeInTheDocument();

    mockSave.mockResolvedValue(undefined);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await act(async () => {});
    expect(screen.queryByText(/disque plein/)).not.toBeInTheDocument();
  });

  it("enregistre les modifications en attente avant de revenir à l'accueil", async () => {
    const { onBack } = await renderEditor();
    key("a", { ctrlKey: true });
    key("Delete");
    mockSave.mockClear();

    act(() => menu().closeProject?.());
    await act(async () => {});

    expect(mockSave).toHaveBeenCalledTimes(1);
    expect(onBack).toHaveBeenCalled();
  });

  it("ne quitte pas l'éditeur si l'enregistrement échoue", async () => {
    const { onBack } = await renderEditor();
    key("a", { ctrlKey: true });
    key("Delete");
    mockSave.mockRejectedValue(new Error("disque plein"));

    act(() => menu().closeProject?.());
    await act(async () => {});

    expect(onBack).not.toHaveBeenCalled();
  });

  it("le garde de fermeture d'onglet enregistre, et refuse la fermeture si l'écriture échoue", async () => {
    let guard: (() => Promise<boolean>) | null = null;
    mockLoad.mockResolvedValue(makeProject());
    render(
      <Editor
        projectDir="/p"
        onBack={vi.fn()}
        onOpenProject={vi.fn()}
        registerCloseGuard={(g) => {
          guard = g;
          return () => {};
        }}
      />,
    );
    await act(async () => {});
    key("a", { ctrlKey: true });
    key("Delete");

    mockSave.mockClear();
    mockSave.mockResolvedValue(undefined as never);
    expect(await guard!()).toBe(true);
    expect(mockSave).toHaveBeenCalledTimes(1);

    key("z", { ctrlKey: true }); // une nouvelle modification en attente
    mockSave.mockRejectedValue(new Error("clé USB retirée"));
    expect(await guard!()).toBe(false);
  });

  it("Nouveau projet passe par onNewProject quand il est fourni, sans fermer l'onglet", async () => {
    mockLoad.mockResolvedValue(makeProject());
    const onBack = vi.fn();
    const onNewProject = vi.fn();
    render(<Editor projectDir="/p" onBack={onBack} onOpenProject={vi.fn()} onNewProject={onNewProject} />);
    await act(async () => {});

    act(() => menu().newProject?.());
    await act(async () => {});

    expect(onNewProject).toHaveBeenCalledTimes(1);
    expect(onBack).not.toHaveBeenCalled();
  });

  it("Nouveau projet revient à l'accueil avec la création ouverte", async () => {
    const { onBack } = await renderEditor();
    act(() => menu().newProject?.());
    await act(async () => {});
    expect(onBack).toHaveBeenCalledWith("new");
  });

  it("ne sauvegarde pas quand le chargement a échoué (aucune écriture dans un dossier inconnu)", async () => {
    vi.useFakeTimers();
    mockLoad.mockRejectedValue(new Error("pas un projet"));
    render(<Editor projectDir="/n" onBack={vi.fn()} onOpenProject={vi.fn()} />);
    await act(async () => {});
    await act(async () => {
      vi.advanceTimersByTime(20_000);
    });
    expect(mockSave).not.toHaveBeenCalled();
  });

  it("affiche le message d'ouverture transmis par l'import (médias à ré-importer)", async () => {
    mockLoad.mockResolvedValue(makeProject());
    render(<Editor projectDir="/p" initialNotice="2 médias à ré-importer" onBack={vi.fn()} onOpenProject={vi.fn()} />);
    await act(async () => {});
    expect(screen.getByText("2 médias à ré-importer")).toBeInTheDocument();
  });

  it("sauvegarde automatiquement 2,5 s après la dernière modification", async () => {
    vi.useFakeTimers();
    mockLoad.mockResolvedValue(makeProject());
    render(<Editor projectDir="/p" onBack={vi.fn()} onOpenProject={vi.fn()} />);
    await act(async () => {});

    key("a", { ctrlKey: true });
    key("g", { ctrlKey: true });

    await act(async () => {
      vi.advanceTimersByTime(2400);
    });
    expect(mockSave).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(100);
    });
    expect(mockSave).toHaveBeenCalledTimes(1);
  });

  it("repousse l'échéance à chaque nouvelle modification", async () => {
    vi.useFakeTimers();
    mockLoad.mockResolvedValue(makeProject());
    render(<Editor projectDir="/p" onBack={vi.fn()} onOpenProject={vi.fn()} />);
    await act(async () => {});

    key("a", { ctrlKey: true });
    key("g", { ctrlKey: true });
    await act(async () => {
      vi.advanceTimersByTime(2000);
    });
    key("g", { ctrlKey: true, shiftKey: true }); // dégroupe : nouvelle mutation
    await act(async () => {
      vi.advanceTimersByTime(2000);
    });
    expect(mockSave).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(500);
    });
    expect(mockSave).toHaveBeenCalledTimes(1);
  });

  it("remonte l'échec de la sauvegarde automatique", async () => {
    vi.useFakeTimers();
    mockSave.mockRejectedValue(new Error("écriture refusée"));
    mockLoad.mockResolvedValue(makeProject());
    render(<Editor projectDir="/p" onBack={vi.fn()} onOpenProject={vi.fn()} />);
    await act(async () => {});

    key("a", { ctrlKey: true });
    key("g", { ctrlKey: true });
    await act(async () => {
      vi.advanceTimersByTime(2500);
    });

    expect(screen.getByText(/écriture refusée/)).toBeInTheDocument();
  });
});

// ── Lecture ─────────────────────────────────────────────────────────────────

describe("Editor — lecture", () => {
  it("avance l'horloge en temps réel pendant la lecture", async () => {
    vi.useFakeTimers();
    mockLoad.mockResolvedValue(makeProject());
    render(<Editor projectDir="/p" onBack={vi.fn()} onOpenProject={vi.fn()} />);
    await act(async () => {});
    expect(timecode()).toBe("00:00:00 / 00:15:00");

    key(" ");
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });

    expect(timecode()).toBe("00:01:00 / 00:15:00");
  });

  it("repart du début quand on lance la lecture à la fin du projet", async () => {
    vi.useFakeTimers();
    mockLoad.mockResolvedValue(makeProject());
    render(<Editor projectDir="/p" onBack={vi.fn()} onOpenProject={vi.fn()} />);
    await act(async () => {});
    key("End");
    expect(timecode()).toBe("00:15:00 / 00:15:00");

    key(" ");
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });

    expect(timecode()).toBe("00:01:00 / 00:15:00");
  });

  it("ignore la répétition clavier de la barre d'espace", async () => {
    vi.useFakeTimers();
    mockLoad.mockResolvedValue(makeProject());
    render(<Editor projectDir="/p" onBack={vi.fn()} onOpenProject={vi.fn()} />);
    await act(async () => {});

    key(" ");
    key(" ", { repeat: true }); // auto-repeat : ne doit pas mettre en pause
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });

    expect(timecode()).toBe("00:01:00 / 00:15:00");
  });

  it("met en pause sur une seconde pression", async () => {
    vi.useFakeTimers();
    mockLoad.mockResolvedValue(makeProject());
    render(<Editor projectDir="/p" onBack={vi.fn()} onOpenProject={vi.fn()} />);
    await act(async () => {});

    key(" ");
    await act(async () => {
      vi.advanceTimersByTime(500);
    });
    key(" ");
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });

    expect(timecode()).toBe("00:00:15 / 00:15:00");
  });

  it("s'arrête et se cale sur la fin quand la lecture atteint la durée du projet", async () => {
    vi.useFakeTimers();
    mockLoad.mockResolvedValue(makeProject({ duration: 0.5 }));
    render(<Editor projectDir="/p" onBack={vi.fn()} onOpenProject={vi.fn()} />);
    await act(async () => {});

    key(" ");
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    // Arrêté net sur la durée, sans la dépasser.
    const end = timecode();
    expect(end).toMatch(/^00:00:15 \//);

    // Et la lecture est bien coupée : le temps ne bouge plus.
    await act(async () => {
      vi.advanceTimersByTime(2000);
    });
    expect(timecode()).toBe(end);
  });

  it("bascule la lecture depuis le bouton du canvas", async () => {
    vi.useFakeTimers();
    mockLoad.mockResolvedValue(makeProject());
    render(<Editor projectDir="/p" onBack={vi.fn()} onOpenProject={vi.fn()} />);
    await act(async () => {});

    fireEvent.click(document.querySelector(".play-btn")!);
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });

    expect(timecode()).toBe("00:01:00 / 00:15:00");
  });
});

// ── Navigation temporelle ───────────────────────────────────────────────────

describe("Editor — navigation dans le temps", () => {
  it("Home et End vont aux bornes du projet", async () => {
    await renderEditor();

    key("End");
    expect(timecode()).toBe("00:15:00 / 00:15:00");

    key("Home");
    expect(timecode()).toBe("00:00:00 / 00:15:00");
  });

  it("les flèches avancent image par image sans sélection", async () => {
    await renderEditor();

    key("ArrowRight");
    expect(timecode()).toBe("00:00:01 / 00:15:00");

    key("ArrowLeft");
    expect(timecode()).toBe("00:00:00 / 00:15:00");
  });

  it("Maj + flèche saute d'une seconde", async () => {
    await renderEditor();

    key("ArrowRight", { shiftKey: true });
    expect(timecode()).toBe("00:01:00 / 00:15:00");
  });

  it("ne recule pas avant le début du projet", async () => {
    await renderEditor();

    key("ArrowLeft", { shiftKey: true });
    expect(timecode()).toBe("00:00:00 / 00:15:00");
  });

  it("retombe sur 30 fps quand le projet n'en déclare pas", async () => {
    await renderEditor(makeProject({ fps: 0 }));

    key("ArrowRight");
    expect(timecode()).toBe("00:00:01 / 00:15:00");
  });

  it("le bouton « retour au début » recale sur le début de la scène active", async () => {
    await renderEditor();
    key("End"); // scène 2, temps local 5
    expect(timecode()).toBe("00:15:00 / 00:15:00");

    fireEvent.click(screen.getByTitle("Back to start"));
    expect(timecode()).toBe("00:10:00 / 00:15:00");
  });

  it("le bouton « suivant » saute à la scène suivante puis à la fin", async () => {
    await renderEditor();

    fireEvent.click(screen.getByTitle("Next"));
    expect(timecode()).toBe("00:10:00 / 00:15:00");

    // Depuis la dernière scène, il n'y a plus de suivante : on va à la fin du projet.
    fireEvent.click(screen.getByTitle("Next"));
    expect(timecode()).toBe("00:15:00 / 00:15:00");
  });

  it("cliquer une scène de la timeline y positionne la tête de lecture", async () => {
    await renderEditor();

    selectScene("Scene 2");
    expect(timecode()).toBe("00:10:00 / 00:15:00");
  });
});

// ── Sélection ───────────────────────────────────────────────────────────────

describe("Editor — sélection", () => {
  it("Ctrl+A sélectionne tous les éléments de la scène active", async () => {
    await renderEditor();

    key("a", { ctrlKey: true });

    expect(screen.getByText("2 elements selected")).toBeInTheDocument();
  });

  it("Échap vide la sélection", async () => {
    await renderEditor();
    key("a", { ctrlKey: true });

    key("Escape");

    expect(screen.getByText("No element selected")).toBeInTheDocument();
  });

  it("sélectionne un calque depuis le panneau des calques", async () => {
    await renderEditor();

    fireEvent.click(layerRow("one"));

    expect(screen.getByText("Text properties")).toBeInTheDocument();
    expect(layerRow("one").className).toContain("selected");
  });

  it("le clic additif ajoute puis retire de la sélection", async () => {
    await renderEditor();

    fireEvent.click(layerRow("one"));
    fireEvent.click(layerRow("two"), { shiftKey: true });
    expect(screen.getByText("2 elements selected")).toBeInTheDocument();

    fireEvent.click(layerRow("two"), { shiftKey: true });
    expect(screen.getByText("Text properties")).toBeInTheDocument();
  });

  it("sélectionner un membre d'un groupe sélectionne tout le groupe", async () => {
    await renderEditor();
    key("a", { ctrlKey: true });
    key("g", { ctrlKey: true });
    key("Escape");
    expect(screen.getByText("No element selected")).toBeInTheDocument();

    fireEvent.click(layerRow("one"));

    expect(screen.getByText("2 elements selected")).toBeInTheDocument();
  });

  it("Ctrl+A ne sélectionne rien dans une scène vide", async () => {
    await renderEditor();
    selectScene("Scene 2");

    key("a", { ctrlKey: true });

    expect(screen.getByText("No element selected")).toBeInTheDocument();
  });
});

// ── Déplacement au clavier ──────────────────────────────────────────────────

describe("Editor — déplacement au clavier", () => {
  it("les flèches déplacent la sélection de 1 % du canvas", async () => {
    await renderEditor();
    key("a", { ctrlKey: true });

    key("ArrowRight");
    key("ArrowDown");

    const els = elementsOf(await savedProject());
    expect(els.map((e) => [e.x, e.y])).toEqual([
      [11, 41],
      [11, 41],
    ]);
  });

  it("Maj accélère le déplacement à 5 %", async () => {
    await renderEditor();
    key("a", { ctrlKey: true });

    key("ArrowUp", { shiftKey: true });

    expect(elementsOf(await savedProject())[0].y).toBe(35);
  });

  it("garde au moins 5 % de l'élément dans le canvas (placement partiellement hors-champ permis)", async () => {
    await renderEditor(makeProject({ compositions: [comp({ elements: [el("one", { x: 94.5, y: -15 })] })] }));
    key("a", { ctrlKey: true });

    key("ArrowRight");
    key("ArrowRight");
    key("ArrowUp");

    // x plafonne à 100 - 5 = 95 ; y (hauteur 20) ne descend pas sous 5 - 20 = -15.
    expect(elementsOf(await savedProject())[0]).toMatchObject({ x: 95, y: -15 });
  });

  it("ignore les flèches verticales sans sélection", async () => {
    await renderEditor();

    key("ArrowDown");

    expect(elementsOf(await savedProject())[0].y).toBe(40);
    expect(timecode()).toBe("00:00:00 / 00:15:00");
  });
});

// ── Édition ─────────────────────────────────────────────────────────────────

describe("Editor — édition des éléments", () => {
  it("supprime la sélection avec Suppr", async () => {
    await renderEditor();
    key("a", { ctrlKey: true });

    key("Delete");

    expect(elementsOf(await savedProject())).toHaveLength(0);
    expect(screen.getByText("No element selected")).toBeInTheDocument();
  });

  it("supprime aussi avec Retour arrière", async () => {
    await renderEditor();
    fireEvent.click(layerRow("one"));

    key("Backspace");

    expect(elementsOf(await savedProject()).map((e) => e.id)).toEqual(["two"]);
  });

  it("duplique la sélection avec Ctrl+D", async () => {
    await renderEditor();
    fireEvent.click(layerRow("one"));

    key("d", { ctrlKey: true });

    const els = elementsOf(await savedProject());
    expect(els).toHaveLength(3);
    expect(screen.getByText("Text properties")).toBeInTheDocument();
  });

  it("copie puis colle avec un décalage de 3 %", async () => {
    await renderEditor();
    fireEvent.click(layerRow("one"));

    key("c", { ctrlKey: true });
    key("v", { ctrlKey: true });

    const els = elementsOf(await savedProject());
    expect(els).toHaveLength(3);
    expect(els[2]).toMatchObject({ x: 13, y: 43 });
    expect(els[2].id).not.toBe("one");
  });

  it("ne colle rien tant que rien n'a été copié", async () => {
    await renderEditor();

    key("v", { ctrlKey: true });

    expect(elementsOf(await savedProject())).toHaveLength(2);
  });

  it("ne copie rien sans sélection", async () => {
    await renderEditor();

    key("c", { ctrlKey: true });
    key("v", { ctrlKey: true });

    expect(elementsOf(await savedProject())).toHaveLength(2);
  });

  it("groupe et dégroupe la sélection", async () => {
    await renderEditor();
    key("a", { ctrlKey: true });

    key("g", { ctrlKey: true });
    let els = elementsOf(await savedProject());
    expect(els[0].group_id).toBeTruthy();
    expect(els[0].group_id).toBe(els[1].group_id);

    key("g", { ctrlKey: true, shiftKey: true });
    els = elementsOf(await savedProject());
    expect(els.map((e) => e.group_id)).toEqual([null, null]);
  });

  it("refuse de grouper un seul élément", async () => {
    await renderEditor();
    fireEvent.click(layerRow("one"));

    key("g", { ctrlKey: true });

    expect(elementsOf(await savedProject())[0].group_id).toBeNull();
  });

  it("déplace les autres membres du groupe avec l'élément déplacé", async () => {
    await renderEditor();
    key("a", { ctrlKey: true });
    key("g", { ctrlKey: true });
    // Retire « two » de la sélection pour éditer « one » seul, groupe toujours actif.
    fireEvent.click(layerRow("two"), { ctrlKey: true });

    fireEvent.change(screen.getByLabelText("X"), { target: { value: "30" } });

    const els = elementsOf(await savedProject());
    expect(els.find((e) => e.id === "one")!.x).toBe(30);
    expect(els.find((e) => e.id === "two")!.x).toBe(30); // même delta (+20)
  });

  it("ne propage rien au groupe pour une propriété non spatiale", async () => {
    await renderEditor();
    key("a", { ctrlKey: true });
    key("g", { ctrlKey: true });
    fireEvent.click(layerRow("two"), { ctrlKey: true });

    fireEvent.change(screen.getByLabelText("W"), { target: { value: "50" } });

    const els = elementsOf(await savedProject());
    expect(els.find((e) => e.id === "one")!.width).toBe(50);
    expect(els.find((e) => e.id === "two")!.width).toBe(80);
  });

  it("supprime un calque depuis le panneau des calques", async () => {
    await renderEditor();
    fireEvent.click(layerRow("one"));

    fireEvent.click(within(layerRow("one") as HTMLElement).getByRole("button"));

    expect(elementsOf(await savedProject()).map((e) => e.id)).toEqual(["two"]);
    expect(screen.getByText("No element selected")).toBeInTheDocument();
  });

  it("réordonne un calque par glisser-déposer", async () => {
    await renderEditor();
    const data = new Map<string, string>();
    const dataTransfer = {
      setData: (k: string, v: string) => data.set(k, v),
      getData: (k: string) => data.get(k) ?? "",
    };

    fireEvent.dragStart(layerRow("two"), { dataTransfer });
    fireEvent.drop(layerRow("one"), { dataTransfer });

    expect(elementsOf(await savedProject()).map((e) => e.id)).toEqual(["two", "one"]);
  });
});

// ── Historique ──────────────────────────────────────────────────────────────

describe("Editor — annuler / rétablir", () => {
  it("annule puis rétablit une modification", async () => {
    await renderEditor();
    key("a", { ctrlKey: true });
    key("g", { ctrlKey: true });
    expect(elementsOf(await savedProject())[0].group_id).toBeTruthy();

    key("z", { ctrlKey: true });
    expect(elementsOf(await savedProject())[0].group_id).toBeNull();

    key("z", { ctrlKey: true, shiftKey: true });
    expect(elementsOf(await savedProject())[0].group_id).toBeTruthy();
  });

  it("accepte Ctrl+Y comme rétablir", async () => {
    await renderEditor();
    key("a", { ctrlKey: true });
    key("g", { ctrlKey: true });
    key("z", { ctrlKey: true });

    key("y", { ctrlKey: true });

    expect(elementsOf(await savedProject())[0].group_id).toBeTruthy();
  });

  it("ne fait rien quand l'historique est vide", async () => {
    await renderEditor();

    key("z", { ctrlKey: true });
    key("y", { ctrlKey: true });

    expect(elementsOf(await savedProject())).toHaveLength(2);
  });

  it("fusionne les déplacements successifs en une seule entrée d'annulation", async () => {
    await renderEditor();
    key("a", { ctrlKey: true });

    key("ArrowRight");
    key("ArrowRight");
    key("ArrowRight");
    expect(elementsOf(await savedProject())[0].x).toBe(13);

    // Un seul undo doit ramener à la position d'origine, pas reculer d'un pas.
    key("z", { ctrlKey: true });
    expect(elementsOf(await savedProject())[0].x).toBe(10);
  });

  it("ne fusionne pas deux réglages différents", async () => {
    await renderEditor();
    key("a", { ctrlKey: true });

    key("ArrowRight"); // clé « nudge » sur x
    key("g", { ctrlKey: true }); // mutation sans clé de fusion

    key("z", { ctrlKey: true });
    expect(elementsOf(await savedProject())[0].group_id).toBeNull();
    expect(elementsOf(await savedProject())[0].x).toBe(11);
  });

  it("pilote aussi l'annulation depuis les boutons du canvas", async () => {
    await renderEditor();
    const undo = screen.getAllByTitle("Undo").slice(-1)[0];
    const redo = screen.getAllByTitle("Redo").slice(-1)[0];
    expect(undo).toBeDisabled();
    expect(redo).toBeDisabled();

    key("a", { ctrlKey: true });
    key("g", { ctrlKey: true });
    expect(undo).toBeEnabled();

    fireEvent.click(undo);
    expect(elementsOf(await savedProject())[0].group_id).toBeNull();
    expect(redo).toBeEnabled();

    fireEvent.click(redo);
    expect(elementsOf(await savedProject())[0].group_id).toBeTruthy();
  });

  it("l'historique nomme les étapes et ramène à celle cliquée", async () => {
    await renderEditor();
    key("a", { ctrlKey: true });
    key("g", { ctrlKey: true });

    fireEvent.click(screen.getByRole("button", { name: "History" }));
    const panel = screen.getByRole("complementary", { name: "History" });
    const steps = within(panel).getByRole("list");
    expect(
      within(steps)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["Opened", "Changed: one (+1)"]);

    fireEvent.click(within(steps).getByRole("button", { name: "Opened" }));
    expect(elementsOf(await savedProject())[0].group_id).toBeNull();
    fireEvent.click(within(steps).getByRole("button", { name: "Changed: one (+1)" }));
    expect(elementsOf(await savedProject())[0].group_id).toBeTruthy();
  });

  it("Édition > Historique affiche puis masque le panneau", async () => {
    await renderEditor();
    act(() => inertBridge.actions.current.toggleHistory?.());
    expect(screen.getByRole("complementary", { name: "History" })).toBeInTheDocument();
    act(() => inertBridge.actions.current.toggleHistory?.());
    expect(screen.queryByRole("complementary", { name: "History" })).not.toBeInTheDocument();
  });
});

// ── Champs de saisie ────────────────────────────────────────────────────────

describe("Editor — raccourcis pendant la saisie", () => {
  it("neutralise les raccourcis quand le focus est dans un champ", async () => {
    await renderEditor();
    fireEvent.click(layerRow("one"));
    const x = screen.getByLabelText("X") as HTMLInputElement;
    x.focus();

    key("Delete");
    key(" ");
    key("ArrowRight");

    const els = elementsOf(await savedProject());
    expect(els).toHaveLength(2);
    expect(els[0].x).toBe(10);
    expect(timecode()).toBe("00:00:00 / 00:15:00");
  });

  it("laisse toutefois passer Ctrl+S depuis un champ", async () => {
    await renderEditor();
    fireEvent.click(layerRow("one"));
    (screen.getByLabelText("X") as HTMLInputElement).focus();

    key("s", { ctrlKey: true });
    await act(async () => {});

    expect(mockSave).toHaveBeenCalledTimes(1);
  });
});

// ── Pistes audio ────────────────────────────────────────────────────────────

describe("Editor — pistes audio", () => {
  const withAudio = () => makeProject({ audio_tracks: [track()] });
  /** Les clips d'éléments viennent en premier ; la piste audio est la dernière voie. */
  const audioClip = () => {
    const clips = document.querySelectorAll(".timeline-clip");
    return clips[clips.length - 1] as HTMLElement;
  };

  it("sélectionne une piste et affiche ses propriétés", async () => {
    await renderEditor(withAudio());

    fireEvent.pointerDown(audioClip());

    expect(screen.getByDisplayValue("Music")).toBeInTheDocument();
  });

  it("met à jour une piste audio", async () => {
    await renderEditor(withAudio());
    fireEvent.pointerDown(audioClip());

    fireEvent.change(screen.getByDisplayValue("Music"), { target: { value: "Thème" } });

    expect((await savedProject()).audio_tracks[0].name).toBe("Thème");
  });

  it("supprime la piste sélectionnée", async () => {
    await renderEditor(withAudio());
    fireEvent.pointerDown(audioClip());

    key("Delete");

    expect((await savedProject()).audio_tracks).toHaveLength(0);
  });

  it("duplique la piste sélectionnée", async () => {
    await renderEditor(withAudio());
    fireEvent.pointerDown(audioClip());

    key("d", { ctrlKey: true });

    const tracks = (await savedProject()).audio_tracks;
    expect(tracks).toHaveLength(2);
    expect(tracks[1].id).not.toBe(tracks[0].id);
  });

  it("ne découpe pas une piste audio", async () => {
    await renderEditor(withAudio());
    fireEvent.pointerDown(audioClip());

    fireEvent.click(
      within(document.querySelector(".timeline-toolbar-left") as HTMLElement).getByRole("button", { name: "Split" }),
    );

    expect((await savedProject()).audio_tracks).toHaveLength(1);
  });
});

// ── Timeline ────────────────────────────────────────────────────────────────

describe("Editor — timeline", () => {
  it("ajoute une scène", async () => {
    await renderEditor();

    fireEvent.pointerDown(screen.getByTitle("Add a scene"));

    expect((await savedProject()).compositions).toHaveLength(3);
  });

  it("duplique une scène et s'y positionne", async () => {
    await renderEditor();

    fireEvent.click(screen.getByTitle("Duplicate scene"));

    const p = await savedProject();
    expect(p.compositions).toHaveLength(3);
    expect(timecode()).toBe("00:10:00 / 00:25:00");
  });

  it("supprime une scène", async () => {
    await renderEditor();

    selectScene("Scene 2");
    fireEvent.click(screen.getByTitle("Delete scene"));

    expect((await savedProject()).compositions.map((c) => c.id)).toEqual(["c1"]);
  });

  it("réordonne les scènes", async () => {
    await renderEditor();

    fireEvent.click(screen.getByTitle("Move scene later"));

    expect((await savedProject()).compositions.map((c) => c.id)).toEqual(["c2", "c1"]);
  });

  it("découpe l'élément sélectionné au temps courant", async () => {
    await renderEditor(
      makeProject({
        compositions: [comp({ elements: [el("one", { start_time: 0, duration: 8 })] })],
        duration: 10,
      }),
    );
    key("ArrowRight", { shiftKey: true }); // t = 1 s, aucune sélection : la tête avance
    fireEvent.click(layerRow("one"));

    fireEvent.click(
      within(document.querySelector(".timeline-toolbar-left") as HTMLElement).getByRole("button", { name: "Split" }),
    );

    const els = elementsOf(await savedProject());
    expect(els).toHaveLength(2);
    expect(els.map((e) => [e.start_time, e.duration])).toEqual([
      [0, 1],
      [1, 7],
    ]);
  });

  it("supprime et duplique depuis la barre d'outils de la timeline", async () => {
    await renderEditor();
    fireEvent.click(layerRow("one"));

    const toolbar = within(document.querySelector(".timeline-toolbar-left") as HTMLElement);
    fireEvent.click(toolbar.getByRole("button", { name: "Duplicate" }));
    expect(elementsOf(await savedProject())).toHaveLength(3);

    fireEvent.click(toolbar.getByRole("button", { name: "Delete" }));
    expect(elementsOf(await savedProject())).toHaveLength(2);
  });
});

// ── Bibliothèque ────────────────────────────────────────────────────────────

describe("Editor — ajout depuis la bibliothèque", () => {
  /** Bascule la bibliothèque sur une catégorie du rail latéral. */
  const openTab = (label: string) => fireEvent.click(screen.getByRole("button", { name: label }));

  it("ajoute un titre et le sélectionne", async () => {
    await renderEditor();

    fireEvent.doubleClick(screen.getByText("Add a title"));

    const els = elementsOf(await savedProject());
    expect(els).toHaveLength(3);
    expect(screen.getByText("Text properties")).toBeInTheDocument();
  });

  it("ajoute un sous-titre", async () => {
    await renderEditor();

    fireEvent.doubleClick(screen.getByText("Default subtitle"));

    const els = elementsOf(await savedProject());
    expect(els).toHaveLength(3);
    // Le sous-titre est posé en bas du cadre, contrairement au titre.
    expect(els[2].y).toBe(62);
  });

  it("ajoute un texte stylisé", async () => {
    await renderEditor();

    fireEvent.doubleClick(screen.getByText("Neon"));

    expect(elementsOf(await savedProject())).toHaveLength(3);
  });

  it("ajoute une forme", async () => {
    await renderEditor();
    openTab("Shapes");

    fireEvent.doubleClick(screen.getByTitle("Ellipse"));

    const els = elementsOf(await savedProject());
    expect(els[2]).toMatchObject({ type: "shape", shape_type: "ellipse" });
  });

  it("ajoute une image importée dans le projet", async () => {
    mockListAssets.mockResolvedValue([{ filename: "photo.png", relative_path: "assets/images/photo.png" }]);
    await renderEditor();
    openTab("Images");
    await act(async () => {});

    fireEvent.doubleClick(screen.getByText("photo.png"));

    const els = elementsOf(await savedProject());
    expect(els[2]).toMatchObject({ type: "image", src: "assets/images/photo.png", name: "photo.png" });
  });

  it("ajoute une vidéo importée dans le projet", async () => {
    mockListAssets.mockResolvedValue([{ filename: "clip.mp4", relative_path: "assets/videos/clip.mp4" }]);
    await renderEditor();
    openTab("Videos");
    await act(async () => {});

    fireEvent.doubleClick(screen.getByText("clip.mp4"));

    const els = elementsOf(await savedProject());
    expect(els[2]).toMatchObject({ type: "video", src: "assets/videos/clip.mp4" });
  });

  it("ajoute une piste audio globale au projet", async () => {
    mockListAssets.mockResolvedValue([{ filename: "theme.mp3", relative_path: "assets/audio/theme.mp3" }]);
    await renderEditor();
    openTab("Audio");
    await act(async () => {});

    fireEvent.doubleClick(screen.getByText("theme.mp3"));

    const p = await savedProject();
    // Une piste audio n'appartient à aucune scène.
    expect(elementsOf(p)).toHaveLength(2);
    expect(p.audio_tracks[0]).toMatchObject({ src: "assets/audio/theme.mp3", name: "theme.mp3" });
    expect(screen.getByDisplayValue("theme.mp3")).toBeInTheDocument();
  });
});

describe("Editor — ordre, alignement et répartition", () => {
  it("avance et recule un élément dans la pile", async () => {
    await renderEditor();
    fireEvent.click(layerRow("one"));

    fireEvent.click(screen.getByTitle("Bring forward"));
    expect(elementsOf(await savedProject()).map((e) => e.id)).toEqual(["two", "one"]);

    fireEvent.click(screen.getByTitle("Bring forward"));
    expect(elementsOf(await savedProject()).map((e) => e.id)).toEqual(["two", "one"]);

    fireEvent.click(screen.getByTitle("Send backward"));
    expect(elementsOf(await savedProject()).map((e) => e.id)).toEqual(["one", "two"]);
  });

  it("aligne la sélection sur un bord", async () => {
    await renderEditor(
      makeProject({
        compositions: [comp({ elements: [el("one", { x: 10 }), el("two", { x: 40, width: 20 })] })],
      }),
    );
    key("a", { ctrlKey: true });

    fireEvent.click(screen.getByTitle("Align left"));

    const els = elementsOf(await savedProject());
    expect(els.map((e) => e.x)).toEqual([10, 10]);
  });

  it("aligne aussi verticalement", async () => {
    await renderEditor(
      makeProject({
        compositions: [comp({ elements: [el("one", { y: 10 }), el("two", { y: 40 })] })],
      }),
    );
    key("a", { ctrlKey: true });

    fireEvent.click(screen.getByTitle("Align top"));

    expect(elementsOf(await savedProject()).map((e) => e.y)).toEqual([10, 10]);
  });

  it("répartit trois éléments horizontalement", async () => {
    await renderEditor(
      makeProject({
        compositions: [
          comp({
            elements: [
              el("one", { x: 0, width: 10 }),
              el("two", { x: 5, width: 10 }),
              el("three", { x: 60, width: 10 }),
            ],
          }),
        ],
      }),
    );
    key("a", { ctrlKey: true });

    fireEvent.click(screen.getByTitle("Distribute horizontally"));

    const xs = elementsOf(await savedProject()).map((e) => e.x);
    // Les extrêmes ne bougent pas, celui du milieu est recentré.
    expect(xs[0]).toBe(0);
    expect(xs[2]).toBe(60);
    expect(xs[1]).toBeGreaterThan(5);
  });

  it("répartit aussi verticalement", async () => {
    await renderEditor(
      makeProject({
        compositions: [
          comp({
            elements: [
              el("one", { y: 0, height: 10 }),
              el("two", { y: 5, height: 10 }),
              el("three", { y: 60, height: 10 }),
            ],
          }),
        ],
      }),
    );
    key("a", { ctrlKey: true });

    fireEvent.click(screen.getByTitle("Distribute vertically"));

    expect(elementsOf(await savedProject())[1].y).toBeGreaterThan(5);
  });

  it("ne répartit rien avec moins de trois éléments", async () => {
    await renderEditor();
    key("a", { ctrlKey: true });

    fireEvent.click(screen.getByTitle("Distribute horizontally"));

    expect(elementsOf(await savedProject()).map((e) => e.x)).toEqual([10, 10]);
  });
});

describe("Editor — transitions de scène", () => {
  it("pose une transition d'entrée", async () => {
    await renderEditor();

    fireEvent.change(screen.getByTitle("Scene entrance transition"), { target: { value: "fade" } });

    const p = await savedProject();
    expect(p.compositions[0].transition_in).toMatchObject({ transition_type: "fade" });
  });

  it("pose une transition de sortie", async () => {
    await renderEditor();

    fireEvent.change(screen.getByTitle("Scene exit transition"), { target: { value: "zoom" } });

    expect((await savedProject()).compositions[0].transition_out).toMatchObject({
      transition_type: "zoom",
    });
  });

  it("retire une transition", async () => {
    await renderEditor();
    fireEvent.change(screen.getByTitle("Scene entrance transition"), { target: { value: "fade" } });

    fireEvent.change(screen.getByTitle("Scene entrance transition"), { target: { value: "" } });

    expect((await savedProject()).compositions[0].transition_in).toBeNull();
  });
});

describe("Editor — glissers sur la timeline", () => {
  /** Simule un glisser horizontal de `deltaPx` à partir de `handle`.
   * (`Element` désigne un élément de projet dans ce fichier — d'où `HTMLElement` ici.) */
  function dragBy(handle: HTMLElement, deltaPx: number) {
    fireEvent.pointerDown(handle, { clientX: 0 });
    fireEvent.pointerMove(window, { buttons: 1, clientX: deltaPx });
    fireEvent.pointerUp(window, { clientX: deltaPx });
  }

  it("redimensionne une scène au glisser", async () => {
    await renderEditor();
    const handle = document.querySelector(".timeline-scene-resize") as HTMLElement;

    // 40 px/s par défaut : +80 px = +2 s.
    dragBy(handle, 80);

    expect((await savedProject()).compositions[0].duration).toBeCloseTo(12, 5);
  });

  it("deux bascules rapprochées d'un réglage à choix restent deux entrées d'annulation", async () => {
    await renderEditor();
    fireEvent.pointerDown(document.querySelector(".element-interaction")!);
    const underline = () => screen.getByRole("button", { name: "Underline" });

    fireEvent.click(underline());
    fireEvent.click(underline());
    expect(underline()).toHaveAttribute("aria-pressed", "false");

    key("z", { ctrlKey: true }); // annule seulement la seconde bascule
    expect(underline()).toHaveAttribute("aria-pressed", "true");
  });

  it("prévient quand raccourcir une scène rend des éléments invisibles", async () => {
    const late = { ...el("late"), start_time: 8 } as Element;
    await renderEditor(makeProject({ compositions: [comp({ elements: [el("one"), late] })] }));
    const handle = document.querySelector(".timeline-scene-resize") as HTMLElement;

    // 10 s → 5 s : l'élément qui commence à 8 s n'est plus visible.
    dragBy(handle, -200);

    expect(await screen.findByText(/1 element\(s\) start after the end of this scene/)).toBeInTheDocument();
  });

  it("ne laisse pas une scène descendre sous la durée minimale", async () => {
    await renderEditor();
    const handle = document.querySelector(".timeline-scene-resize") as HTMLElement;

    dragBy(handle, -10_000);

    expect((await savedProject()).compositions[0].duration).toBeGreaterThan(0);
  });

  it("règle le chevauchement entre deux scènes", async () => {
    await renderEditor();

    fireEvent.change(screen.getByTitle(/Crossfade overlap/), { target: { value: "1.5" } });

    const p = await savedProject();
    expect(p.compositions[0].overlap_next).toBeCloseTo(1.5, 5);
    expect(p.compositions[1].start_time).toBeCloseTo(8.5, 5);
  });

  it("déplace un clip d'élément dans la scène", async () => {
    await renderEditor();
    // Le premier élément est tout en bas de la pile, donc sur la dernière ligne.
    const clips = document.querySelectorAll<HTMLElement>(".timeline-clip");
    const clip = clips[clips.length - 1];

    dragBy(clip, 80);

    const els = elementsOf(await savedProject());
    expect(els[0].start_time).toBeCloseTo(2, 5);
  });

  it("réordonne l'empilement en glissant une ligne de la timeline", async () => {
    await renderEditor();
    const names = () => [...document.querySelectorAll(".timeline-label-name")].map((n) => n.textContent);
    expect(names()).toEqual(["two", "one"]); // le dessus de la pile en premier
    const top = document.querySelector("[data-element-row]") as HTMLElement;

    fireEvent.pointerDown(top, { clientX: 0, clientY: 0 });
    fireEvent.pointerMove(window, { buttons: 1, clientX: 0, clientY: 100 }); // sous les lignes
    fireEvent.pointerUp(window);

    expect(names()).toEqual(["one", "two"]);
    expect(elementsOf(await savedProject()).map((e) => e.id)).toEqual(["two", "one"]);
  });

  it("redimensionne un clip d'élément", async () => {
    await renderEditor();
    const handles = document.querySelectorAll<HTMLElement>(".timeline-clip .timeline-clip-resize");
    const handle = handles[handles.length - 1];

    dragBy(handle, -80);

    const els = elementsOf(await savedProject());
    expect(els[0].duration).toBeCloseTo(8, 5);
  });

  it("déplace une piste audio sur la timeline entière", async () => {
    await renderEditor(makeProject({ audio_tracks: [track()] }));
    const clips = document.querySelectorAll(".timeline-clip");
    const clip = clips[clips.length - 1] as HTMLElement;

    dragBy(clip, 120);

    expect((await savedProject()).audio_tracks[0].start_time).toBeCloseTo(3, 5);
  });

  it("redimensionne une piste audio", async () => {
    await renderEditor(makeProject({ audio_tracks: [track()] }));
    const handles = document.querySelectorAll(".timeline-clip-resize");

    dragBy(handles[handles.length - 1] as HTMLElement, 80);

    expect((await savedProject()).audio_tracks[0].duration).toBeCloseTo(10, 5);
  });

  it("déplace la tête de lecture en cliquant la règle", async () => {
    await renderEditor();
    const ruler = document.querySelector(".timeline-ruler") as HTMLElement;
    ruler.getBoundingClientRect = () => ({ left: 0, width: 1000 }) as DOMRect;
    const lanes = document.querySelector(".timeline-lanes") as HTMLElement;
    lanes.getBoundingClientRect = () => ({ left: 0, width: 1000 }) as DOMRect;

    fireEvent.pointerDown(ruler, { clientX: 200 });

    // 200 px à 40 px/s = 5 s.
    expect(timecode()).toBe("00:05:00 / 00:15:00");
  });
});

// ── Boîtes de dialogue ──────────────────────────────────────────────────────

describe("Editor — menus et dialogues", () => {
  it("ouvre un autre projet", async () => {
    const { onOpenProject } = await renderEditor();
    mockOpen.mockResolvedValue("/autre/projet");

    act(() => menu().openProject?.());
    await act(async () => {});

    expect(onOpenProject).toHaveBeenCalledWith("/autre/projet");
  });

  it("ne fait rien si la sélection de dossier est annulée", async () => {
    const { onOpenProject } = await renderEditor();
    mockOpen.mockResolvedValue(null);

    act(() => menu().openProject?.());
    await act(async () => {});

    expect(onOpenProject).not.toHaveBeenCalled();
  });

  it("importe un projet JSON hérité", async () => {
    const { onOpenProject } = await renderEditor();
    mockPickText.mockResolvedValue({
      name: "projet.json",
      content: JSON.stringify({ name: "Ancien", width: 1280, height: 720, duration: 7, fps: 24 }),
    });
    mockOpen.mockResolvedValueOnce("/dest");
    mockNewProject.mockResolvedValue("/dest/Ancien.lvproj");

    act(() => menu().importLegacy?.());
    await act(async () => {});

    expect(mockNewProject).toHaveBeenCalledWith(
      expect.objectContaining({ parent_dir: "/dest", name: "Ancien", width: 1280, height: 720, fps: 24 }),
    );
    expect(mockSave).toHaveBeenCalledWith("/dest/Ancien.lvproj", expect.objectContaining({ name: "Ancien" }));
    expect(onOpenProject).toHaveBeenCalledWith("/dest/Ancien.lvproj", undefined);
  });

  it("prévient quand l'import contient des médias aux chemins absolus", async () => {
    const { onOpenProject } = await renderEditor();
    mockPickText.mockResolvedValue({
      name: "projet.json",
      content: JSON.stringify({
        compositions: [
          { id: "c", duration: 3, elements: [{ type: "image", src: "/home/me/a.png", width: 10, height: 10 }] },
        ],
      }),
    });
    mockOpen.mockResolvedValueOnce("/dest");
    mockNewProject.mockResolvedValue("/dest/x.lvproj");

    act(() => menu().importLegacy?.());
    await act(async () => {});

    expect(onOpenProject).toHaveBeenCalledWith("/dest/x.lvproj", expect.stringContaining("1 media file(s)"));
  });

  it("abandonne l'import si le JSON n'est pas choisi", async () => {
    await renderEditor();
    mockPickText.mockResolvedValue(null);

    act(() => menu().importLegacy?.());
    await act(async () => {});

    expect(mockNewProject).not.toHaveBeenCalled();
    expect(mockOpen).not.toHaveBeenCalled();
  });

  it("abandonne l'import si le dossier de destination n'est pas choisi", async () => {
    await renderEditor();
    mockPickText.mockResolvedValue({ name: "p.json", content: "{}" });
    mockOpen.mockResolvedValueOnce(null);

    act(() => menu().importLegacy?.());
    await act(async () => {});

    expect(mockNewProject).not.toHaveBeenCalled();
  });

  it("remonte une erreur d'import sans remplacer l'éditeur", async () => {
    await renderEditor();
    mockPickText.mockResolvedValue({ name: "p.json", content: "pas du json" });
    mockOpen.mockResolvedValueOnce("/dest");

    act(() => menu().importLegacy?.());

    expect(await screen.findByText(/Import failed/)).toBeInTheDocument();
    // L'éditeur reste affiché : rien n'est perdu.
    expect(document.querySelector(".editor-timeline")).toBeInTheDocument();
  });

  it("ouvre puis referme les réglages", async () => {
    await renderEditor();

    act(() => menu().openSettings?.());
    await act(async () => {});
    expect(screen.getByText("Pexels")).toBeInTheDocument();

    fireEvent.click(document.querySelector(".modal-close")!);
    await waitFor(() => expect(screen.queryByText("Pexels")).not.toBeInTheDocument());
  });
});

// ── Calques d'effet ─────────────────────────────────────────────────────────

describe("Editor — calques d'effet", () => {
  it("duplique puis supprime le seul calque sélectionné, pas la vidéo", async () => {
    const layer = (id: string, start: number) => ({
      id,
      start,
      duration: 1,
      effect: { kind: "blur", radius: 8 } as const,
    });
    const video = {
      ...createVideoElement("assets/videos/clip.mp4", "clip"),
      id: "v1",
      layers: [layer("l1", 0), layer("l2", 2)],
    } as Element;
    await renderEditor(makeProject({ compositions: [comp({ elements: [video] })], duration: 10 }));
    const layersOf = async () => (elementsOf(await savedProject())[0] as { layers: { id: string }[] }).layers;
    const bar = () => document.querySelector(".timeline-clip.timeline-layer") as HTMLElement;

    fireEvent.pointerDown(bar(), { button: 0, buttons: 1 });
    fireEvent.pointerUp(window);
    expect(bar()).toHaveClass("selected");
    key("d", { ctrlKey: true });
    expect(await layersOf()).toHaveLength(3);
    key("Delete");
    expect((await layersOf()).map((l) => l.id)).toEqual(["l1", "l2"]);
    // Plus de calque sélectionné : Suppr retire de nouveau la vidéo.
    key("Delete");
    expect(elementsOf(await savedProject())).toEqual([]);
  });
});

describe("Editor — limite du média", () => {
  it("ne laisse pas un son durer plus que son fichier", async () => {
    reportMediaDuration("/p", "assets/audio/short.wav", 1);
    const short = track({ src: "assets/audio/short.wav", duration: 0.5 });
    await renderEditor(makeProject({ compositions: [comp()], duration: 10, audio_tracks: [short] }));
    const clip = document.querySelector(".timeline-clip .timeline-clip-trim")!.parentElement!;

    fireEvent.pointerDown(clip.querySelector(".timeline-clip-resize")!, { clientX: 0, button: 0, buttons: 1 });
    fireEvent.pointerMove(window, { clientX: 400, buttons: 1 });
    fireEvent.pointerUp(window);

    expect((await savedProject()).audio_tracks[0].duration).toBe(1);
  });
});

describe("Editor — suppression d'une séquence au clavier", () => {
  it("demande confirmation seulement si la séquence n'est pas vide", async () => {
    const answer = vi.mocked(ask);
    await renderEditor();
    const names = async () => (await savedProject()).compositions.map((c) => c.name);

    selectScene("Scene 1");
    answer.mockResolvedValueOnce(false);
    key("Delete");
    await act(async () => {});
    expect(answer).toHaveBeenCalledTimes(1);
    expect(await names()).toEqual(["Scene 1", "Scene 2"]);

    selectScene("Scene 2");
    key("Delete");
    await act(async () => {});
    expect(answer).toHaveBeenCalledTimes(1);
    expect(await names()).toEqual(["Scene 1"]);

    // La dernière séquence reste.
    selectScene("Scene 1");
    key("Delete");
    await act(async () => {});
    expect(answer).toHaveBeenCalledTimes(1);
    expect(await names()).toEqual(["Scene 1"]);
  });
});
