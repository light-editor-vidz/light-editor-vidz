# Journal des modifications

Les changements notables de LightEditorVidz sont listés ici, du plus récent au plus ancien.
La version anglaise est dans [CHANGELOG.md](CHANGELOG.md) — gardez les deux synchronisées.

Le format suit [Keep a Changelog](https://keepachangelog.com/fr/1.1.0/) et le projet utilise le [versionnage sémantique](https://semver.org/lang/fr/).

## [Unreleased]

## [1.7.0] - 2026-12-23

### Ajouté

- Timeline : glisser la ligne d’un clip vers le haut ou le bas change l’ordre d’empilement (la ligne du haut est au premier plan). Les lignes listent désormais le premier plan en haut, comme le panneau des calques.

### Corrigé

- Déplacer la barre de temps ne sélectionne plus le texte de la timeline (bande orange sur les lignes).

## [1.6.0] - 2026-12-22

### Ajouté

- Vue Vidéo : un bouton **Capturer** prend l’image affichée en PNG pleine taille, ou celle d’un temps saisi. La capture peut ensuite être enregistrée où l’on veut ou ouverte dans l’onglet Image.

## [1.5.0] - 2026-12-22

### Ajouté

- Calques d’effet liés à une vidéo d’un projet : vitesse, filtre de couleur, zoom ou flou sur une plage de temps du clip, réglés dans les propriétés ou à la souris sur la timeline, visibles dans l’aperçu et appliqués à l’export (le son suit les changements de vitesse). La durée du clip ne change pas.
- Trois calques d’effet de plus pour les changements façon TikTok : secousse, flash et éclair, dessinés par l’application.
- Un onglet **Effets** qui les range par famille, avec arrêt sur image, coup de zoom, battement, rebond, stroboscope, fondus, glitch, VHS, bandes cinéma, cadre néon, neige, pluie, confettis, bulles, cœurs et étincelles.
- Timeline : le bord gauche des clips, des calques d’effet et des pistes audio se tire ; les bords s’aimantent entre eux et à la tête de lecture (Alt pour désactiver) ; Supprimer et Dupliquer n’agissent que sur le calque d’effet sélectionné.
- Une piste audio s’arrête à la fin de son clip ou de son fichier, et la pré-écoute en ligne s’arrête quand le son est ajouté.
- Une vidéo ou un son ne s’étire plus au-delà de la durée de son fichier (sauf vidéo en boucle).
- La durée d’une séquence s’aimante aux clips, aux effets, aux fins de fichier et à la tête de lecture ; la touche Suppr retire la séquence sélectionnée, avec confirmation si elle n’est pas vide.
- L’aperçu vidéo est plus fluide quand on fait glisser la tête de lecture : un nouveau saut attend la fin du précédent.
- Effets de décor redessinés (neige, pluie, confettis, bulles, cœurs, étincelles) : plans de profondeur, halos doux, confettis qui se retournent, étoiles qui scintillent. Leurs tirages au hasard ne s’alignent plus en diagonales.
- Bibliothèque d’images : les GIF portent un badge, et un damier derrière les vignettes montre les images transparentes.

### Corrigé

- Export : le mouvement Ken Burns d’une image ou d’une vidéo ajustée en largeur ou en hauteur parcourt désormais la même distance que dans l’aperçu.

## [1.4.4] - 2026-12-14

### Modifié

- Mise à jour des bibliothèques de l’application, dont celles de décodage et de rééchantillonnage audio.

## [1.4.3] - 2026-12-11

### Corrigé

- macOS : tout le bundle de l’application reçoit désormais une signature ad hoc quand aucun certificat Apple n’est configuré, au lieu d’une signature incomplète que macOS rejette comme invalide. L’application n’est toujours pas notarisée : macOS peut demander de l’autoriser au premier lancement.

## [1.4.2] - 2026-12-10

### Sécurité

- Dépendance `serde_json` (1.0.157) mise à jour pour corriger trois vulnérabilités publiées.

### Corrigé

- La génération de sous-titres avec le modèle Whisper local ne ferme plus l'application sur la plupart des processeurs (Linux x86_64 et ARM64) : le build de release de whisper.cpp utilisait les instructions de la machine de compilation (AVX-512, SVE). Il vise désormais AVX2 sur x86_64, ARMv8-A sur Linux ARM64 et l'Apple M1 sur macOS. Sur un processeur x86_64 sans AVX2, la transcription locale est refusée avec un message au lieu de planter.

## [1.4.1] - 2026-12-01

### Corrigé

- Linux : le `.deb` et le `.rpm` n'installent plus `/usr/bin/ffmpeg` ni `/usr/bin/ffprobe`, ce qui bloquait l'installation du paquet `ffmpeg` du système et de toute application qui en dépend. Les binaires embarqués s'appellent désormais `ffmpeg-lev` et `ffprobe-lev`.

## [1.4.0] - 2026-11-26

### Sécurité

- Dépendances `cookie` (0.18.3) et `url` (2.5.9) mises à jour pour corriger deux vulnérabilités publiées.

### Ajouté

- Vue Vidéo : « Couper les silences » repère les pauses du son et retire celles que vous choisissez.
- Normalisation du volume ressenti (-14, -16 ou -23 LUFS) à l'export du projet, de la vue Vidéo et de la vue Audio ; un son trop faible pour être monté garde son niveau, et c'est signalé.
- Zones sûres TikTok, Instagram Reels et YouTube Shorts sur l'aperçu d'une image 9:16 (jamais exportées).
- Une piste audio peut baisser sous les autres sons (6, 12 ou 18 dB), dans l'aperçu comme à l'export.
- Nettoyage de la voix à l'export des vues Audio et Vidéo : trois niveaux, réduction du bruit et noise gate.
- Préréglages par destination (TikTok, Reels, Shorts, YouTube, X, LinkedIn, Facebook) avec un contrôle avant l'export puis sur le fichier produit. Les limites des plateformes sont indicatives et ne bloquent jamais un export.
- Fond vert sur les éléments vidéo d'un projet, dans l'aperçu comme à l'export.

### Corrigé

- Des pistes fortes additionnées ne saturent plus : le mix est plafonné à -1 dBFS.
- Les vidéos HDR (iPhone, HDR10, HLG) sont converties en SDR au lieu de sortir délavées ou étiquetées HDR.
- Le bandeau de notification de l'éditeur est lisible en thème clair.
- Les fenêtres d'export plus hautes que l'écran défilent au lieu de cacher leurs boutons.
- Le surlignage des sous-titres mot à mot suit les temps donnés par la transcription ; un `.srt` importé garde l'estimation.

## [1.3.1] - 2026-11-19

### Modifié

- Tout ce que propose la médiathèque s'ajoute maintenant à la scène au double-clic (textes, formes, vidéos, images, sons, images libres en ligne) au lieu d'un simple clic.

### Corrigé

- Une vidéo placée dans une séquence ne scintille plus au démarrage de la lecture, et une pause pendant ce démarrage ne la laisse plus jouer.
- Un média peut être supprimé de la médiathèque quand seul l'historique d'annulation l'utilisait ; ces pas d'annulation sont oubliés (le message demandait à tort de le retirer de la timeline).

## [1.3.0] - 2026-11-19

### Ajouté

- L'édition d'un média du projet se fait dans son propre onglet : double-clic sur un clip (timeline ou canvas), clic droit, crayon de la médiathèque ou bouton « Éditer dans un onglet ». L'onglet reprend les réglages du clip (rognage, vitesse, recadrage, filtre, fondus…) et l'export peut être enregistré comme nouvelle version du média dans le projet (l'original reste dans la médiathèque), appliquée à un clip ou à tous ceux qui l'utilisent, en un seul pas d'annulation.
- Les clips qui réclament plus que ce que leur média contient sont entourés sur la timeline.

### Modifié

- Le panneau de propriétés ne garde que les réglages du clip : le filtre et le recadrage vidéo et le filtre audio se règlent maintenant dans l'onglet du média.

## [1.2.2] - 2026-11-19

Corrections issues d'un audit complet du code.

### Sécurité

- Les chemins de sortie et d'import de l'export de projet, de l'import d'assets et de l'ouverture d'images passent par l'approbation des chemins ; la permission `store:default`, inutilisée, est retirée ; les téléchargements de médias libres sont limités aux hôtes des fournisseurs, y compris après une redirection ; la CSP et le CORS du serveur média sont resserrés.

### Corrigé

- Vidéo : exporter par-dessus le fichier source ne peut plus le supprimer ; l'export est écrit dans un fichier temporaire puis renommé, et une erreur de lecture n'efface plus le montage.
- Export : la transparence du texte et de l'ombre, l'espacement des lettres, les vidéos de smartphone tournées, l'orientation EXIF des photos, la transition de flou, l'apparition ligne par ligne, le Ken Burns et les couleurs invalides correspondent maintenant à l'aperçu ; les saccades d'images sont supprimées ; chaque vidéo est décodée une seule fois au lieu d'une fois par worker.
- Quitter attend ou annule les exports en cours, les fichiers temporaires orphelins sont nettoyés au démarrage, et l'annulation pendant la finalisation d'une vidéo est prise en compte.
- Image : les bombes de décompression sont refusées, retirer l'EXIF garde l'orientation et supprime le GPS, réinitialiser un outil ne rejoue plus d'étapes dans le mauvais repère, l'état « modifié » est fiable, et Ctrl+Q demande confirmation.
- Sous-titres : un sous-titre généré est conservé si la traduction enchaînée échoue, l'annulation n'est plus perdue, les requêtes POST ne sont rejouées que si c'est sûr, et un avertissement signale que la détection de la parole était indisponible.
- Plusieurs onglets des vues Vidéo et Audio ne partagent plus leur aperçu, leur annulation ni leur progression.
- L'ouverture d'un projet depuis sa sauvegarde est signalée ; la file d'export affiche sa position.

### Modifié

- Image : la balance des blancs, le flou et le redimensionnement travaillent en lumière linéaire, et les opérations lourdes sont parallélisées.
- Audio : la mémoire utilisée lors d'un changement de vitesse est divisée par deux ; la stabilisation est mesurée par segment.
- Les sources vidéo ne sont plus chargées en mémoire à l'ouverture d'un projet.
- Les builds de release utilisent une seule unité de génération et des symboles retirés ; la CI lance aussi clippy, rustfmt, prettier et les audits, et les actions GitHub sont épinglées.
- Dépendances mises à jour (imageproc 0.27 et les dernières versions compatibles des autres paquets npm et crates Rust) ; Dependabot n'est plus utilisé.

## [1.2.0] - 2026-11-16

### Ajouté

- Vidéo : un bouton **Découper en séquences** dans la barre latérale droite. Les scènes sont détectées automatiquement et présentées en une rangée de vignettes sous la vidéo entière. Cochez celles à garder et glissez-déposez-les pour les réordonner ; l'aperçu joue le rendu final (les séquences cochées, dans l'ordre), et un clic sur une vignette joue cette séquence en boucle jusqu'à ce que vous appuyiez sur le play du lecteur ou utilisiez sa barre de position. Les séquences gardées sont fusionnées en une seule vidéo, qui devient celle que vous éditez.
- Vidéo : un bouton **Séparer la piste audio** dans la section Audio de la barre latérale droite. Le son est enregistré à côté de la vidéo (`<nom> (audio).m4a`, ou FLAC quand le codec ne peut pas être copié) et s'ouvre dans un onglet de la vue Audio.

### Corrigé

- Vidéo : les vignettes de la timeline affichaient du bruit au lieu des images de la vidéo ; elles sont maintenant extraites par ffmpeg.
- Écran d'accueil : les trois boutons d'outils sont centrés sous le logo.

## [1.1.2] - 2026-11-13

### Modifié

- Dépendances mises à jour : i18next 27, react-i18next 18, TypeScript 6.0, et les dernières versions compatibles des autres paquets npm et crates Rust.

## [1.1.1] - 2026-11-12

### Corrigé

- La version macOS : whisper.cpp est maintenant compilé pour macOS 11 ou plus récent, ce que la 1.1.0 ne faisait pas ; elle n'a donc été publiée que pour Linux.

## [1.1.0] - 2026-11-12

### Ajouté

- Génération de sous-titres (issue de LightGenSubz), là où se trouve le média : dans la vue Vidéo (panneau Sous-titres, « Générer à partir de l'audio… »), dans la vue Audio (bouton de l'en-tête), sur un élément vidéo ou une piste audio d'un projet (panneau des propriétés) et pour le projet entier (barre du haut ou menu Fichier) — le mixage de toutes les scènes et sons est transcrit en un seul jeu. La transcription se fait en local (whisper.cpp, modèles base / small / medium) ou via Groq, OpenAI, Deepgram ou AssemblyAI ; la traduction en local (NLLB-200) ou via DeepL, OpenAI, Google Translate ou Azure Translator. Dans un projet, le résultat peut être ajouté en éléments texte, enregistré en `.srt` / `.vtt` / `.ass`, ou les deux ; dans la vue Vidéo, il peut servir directement de sous-titres incrustés.
- Un bouton Vidéo sur l'accueil ouvre la vue vidéo de LightCutVidz — coupe, vitesse, recadrage, formats réseaux sociaux, rotation, 20 filtres de couleur, sous-titres gravés, stabilisation et export en MP4, MOV, WebM, AVI ou GIF avec file d'exports — aux couleurs de l'éditeur. Fichier > Ouvrir un fichier… y ouvre une vidéo.
- Un élément vidéo d'un projet peut avoir un filtre de couleur et un recadrage, visibles en direct et appliqués à l'export.
- Un bouton Image sur l'accueil ouvre la vue image de LightCutImgz — recadrage, rotation, symétrie, redimensionnement, taille du canvas, ajustements, filtres, retouche d'objet, pipette, EXIF, historique et export — aux couleurs de l'éditeur. Fichier > Ouvrir un fichier… y ouvre une image au lieu de créer un projet.
- Onglets : l'accueil, chaque projet ouvert et chaque fichier audio ouvert ont leur propre onglet.
- Un bouton Audio sur l'accueil ouvre la vue audio de LightCutSoundz — forme d'onde avec coupes, fondus, normalisation, vitesse, filtres, aperçu en direct, annuler / rétablir et export en WAV, MP3, FLAC, OGG ou M4A — aux couleurs de l'éditeur.
- Fichier > Ouvrir un fichier… (Ctrl+O) ouvre un fichier audio dans un onglet Audio ; une vidéo ou une image crée un nouveau projet qui la contient. On peut aussi déposer des fichiers sur la fenêtre. L'ancien « Ouvrir un projet » devient Fichier > Ouvrir un dossier de projet… (Ctrl+Maj+O).
- Pistes audio : les fondus suivent une courbe linéaire ou à puissance constante, la vitesse va de 0,25× à 4× (la hauteur du son est conservée), et on peut appliquer un filtre passe-bas, passe-haut (12 à 48 dB/octave) ou passe-bande.
- Export audio seul : le mix de toutes les pistes et du son de vos vidéos, en WAV (16 bits, 24 bits ou 32 bits flottants), MP3, FLAC, OGG Vorbis ou M4A.
- Panneau Historique dans les vues Audio, Vidéo et Image et dans les projets : chaque étape est listée avec un nom lisible (« Coupe ajoutée », « Recadrage », « Déplacement : Titre »…), et un clic revient — ou avance — à n'importe quelle étape. Édition > Historique (Ctrl+Maj+H) ou bouton Historique à côté d'Annuler / Rétablir.
- Vue Image : Fichier > Réglages… (Ctrl+Virgule) règle le format d'export et la qualité JPEG par défaut, et efface les images récentes.
- Les sous-titres peuvent être traduits après leur génération, depuis la langue détectée ou une langue choisie. L'original est gardé à côté de la traduction, dans deux onglets ; chacun se corrige et s'enregistre séparément, et « Version utilisée » décide laquelle est liée au média ou ajoutée au projet. Une traduction demandée avant la génération ne remplace plus l'original.
- La fenêtre des sous-titres indique quand un moteur cloud reçoit l'audio ou le texte, et affiche le temps écoulé et une estimation du temps restant pendant le travail.

### Corrigé

- Vue Vidéo : les vidéos se lisent sur Linux, où le WebView refuse les protocoles internes dans `<video>`, grâce à un flux strictement local ; une vidéo qu'il ne sait pas décoder est transcodée pour l'aperçu.
- Vue Vidéo : le bouton Générer des sous-titres ouvre sa fenêtre, Ctrl+Z / Ctrl+Y fonctionnent de nouveau et les vidéos ouvertes apparaissent dans les fichiers récents.
- La génération de sous-titres utilise le ffmpeg embarqué au lieu d'en exiger un sur le système ; elle s'annule pendant le mixage d'un projet, et quitter pendant un traitement nettoie ce qu'il a créé.
- Fenêtre de sous-titres : fermer la boîte d'enregistrement n'ajoute plus les sous-titres deux fois, la vue Audio peut enregistrer son résultat, la région Azure peut être saisie, une clé d'API enregistrée peut être oubliée, et les erreurs sans code sont lisibles.
- Vue Image : la copie dans le presse-papiers fonctionne de nouveau et la taille de la grille est de retour (menu Édition).
- La fenêtre d'export vidéo n'attend plus indéfiniment un travail qui se termine aussitôt.
- Vue Image : les fenêtres, cartes, bordures et textes gris étaient transparents ; ils retrouvent leurs couleurs.
- Les erreurs cloud des sous-titres (clé API refusée, quota atteint, service indisponible) sont traduites au lieu de s'afficher en anglais.

### Modifié

- Le `.deb` Linux installe `gstreamer1.0-libav` : le H.264 et l'AAC se prévisualisent sans rien installer d'autre.
- Les exports des vues Vidéo, Audio et Image peuvent être ajoutés à un ou plusieurs projets et apparaissent dans leur médiathèque.
- Les sous-titres générés sont associés automatiquement à leur vidéo ou à leur son. Dans un projet, ils s'activent à l'ajout du média ou depuis ses propriétés, suivent le média quand il est déplacé, coupé ou accéléré, et ont leur propre taille et position.
- Le texte des sous-titres générés se corrige juste après la génération et, dans la vue Vidéo, pendant leur utilisation.
- Un média passé en ligne de commande s'ouvre dans son onglet ; un second lancement le confie à la fenêtre ouverte.
- Le filtre de couleur « vignette » d'un élément vidéo est maintenant visible dans l'aperçu de l'éditeur.
- Les erreurs du moteur de sous-titres (pas d'audio, clé d'API absente, réseau, …) sont traduites.
- La vue Vidéo réessaie avec un aperçu transcodé quand le système ne sait pas décoder une vidéo d'abord jugée lisible.
- ffmpeg et ffprobe sont désormais livrés avec l'application : rien à installer, sur toutes les plateformes.
- Les versions sont compilées pour Linux x86_64, Linux arm64 et macOS Apple Silicon (les Mac Intel ne sont plus pris en charge).
- Exporter depuis les vues Vidéo, Audio et Image : choisissez « Sur mon ordinateur », « Ajouter à un projet », ou les deux. Sans l'ordinateur, aucune fenêtre d'enregistrement ne s'ouvre : le fichier va directement dans la médiathèque de chaque projet coché.
- Quitter ou redémarrer pour une mise à jour pendant un travail en cours (file d'exports vidéo, export audio, image ou projet, génération de sous-titres) demande d'abord confirmation et liste ce qui s'arrêterait.
- Les paquets Linux sont construits sur Ubuntu 24.04 et demandent glibc 2.39 ou plus (le moteur de traduction local l'exige).

## [1.0.2] - 2026-11-02

### Modifié

- La barre de mise à jour est identique dans toutes les applications : même hauteur, mêmes libellés, mêmes boutons dans le même ordre.

## [1.0.1] - 2026-11-02

### Modifié

- Dépendances mises à jour vers leurs dernières versions compatibles.
- L'anneau de focus clavier est supprimé partout (boutons, champs, menus, curseurs, cases à cocher).

## [1.0.0] - 2026-10-30

### Ajouté

- Première version stable. Le README liste tout ce que fait LightEditorVidz.
