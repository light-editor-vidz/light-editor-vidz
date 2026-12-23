import type { PointerEvent as ReactPointerEvent } from "react";

/**
 * Démarre un drag horizontal au clic (utilisé par la timeline pour déplacer/redimensionner
 * scènes, clips d'éléments et pistes audio). Factorise le boilerplate d'écouteurs
 * pointermove/pointerup sur `window`, dupliqué 3× avant cette extraction.
 */
/** Déplacement (px) en dessous duquel un appui reste un clic : aucun changement n'est émis. */
export const DRAG_THRESHOLD_PX = 3;

export function startHorizontalDrag(
  e: ReactPointerEvent,
  onMove: (deltaPx: number, event: PointerEvent) => void,
  onEnd?: () => void,
) {
  e.stopPropagation();
  e.preventDefault();
  const startX = e.clientX;
  let moved = false;

  function move(ev: PointerEvent) {
    // Bouton relâché hors de la fenêtre : aucun `pointerup` n'arrive, le geste est terminé.
    if (ev.buttons === 0) {
      up();
      return;
    }
    const delta = ev.clientX - startX;
    // Un clic avec micro-mouvement ne doit pas modifier le projet (entrée d'annulation inutile).
    if (!moved && Math.abs(delta) <= DRAG_THRESHOLD_PX) return;
    moved = true;
    onMove(delta, ev);
  }
  function up() {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", up);
    onEnd?.();
  }
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", up);
}

/**
 * Démarre un glisser vertical au clic (réordonner des lignes). `onMove` reçoit la position
 * verticale du pointeur dès que le geste dépasse le seuil ; `onEnd(moved)` clôt le geste
 * (`moved` faux : c'était un simple clic).
 */
export function startVerticalDrag(
  e: ReactPointerEvent,
  onMove: (clientY: number) => void,
  onEnd: (moved: boolean) => void,
) {
  e.stopPropagation();
  e.preventDefault();
  const startY = e.clientY;
  let moved = false;

  function move(ev: PointerEvent) {
    if (ev.buttons === 0) {
      up();
      return;
    }
    if (!moved && Math.abs(ev.clientY - startY) <= DRAG_THRESHOLD_PX) return;
    moved = true;
    onMove(ev.clientY);
  }
  function up() {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", up);
    onEnd(moved);
  }
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", up);
}
