//! Modèle de données unique de light-editor-vidz : Project -> Composition -> Element.
//!
//! Un seul système de coordonnées (x/y = coin haut-gauche, width/height, rotation),
//! partagé par la preview (React, via les bindings TS générés) et l'export (natif). Pas de conversion ancre/coin
//! comme dans l'ancien projet. `x`/`y`/`width`/`height` sont exprimés en **pourcentage
//! du canvas** (0-100), pas en pixels absolus : la position reste correcte quelle que
//! soit la résolution du projet ou le niveau de zoom de l'aperçu.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Project {
    pub name: String,
    pub width: u32,
    pub height: u32,
    pub fps: u32,
    pub duration: f64,
    pub compositions: Vec<Composition>,
    /// Pistes audio globales au projet : contrairement aux éléments, une piste n'appartient pas
    /// à une scène — son `start_time` est absolu sur la timeline du projet et elle peut couvrir
    /// plusieurs scènes ou toute la vidéo. `serde(default)` : les anciens projets stockaient les
    /// pistes par scène (voir la migration dans `project::from_json`).
    #[serde(default)]
    pub audio_tracks: Vec<AudioTrack>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Composition {
    pub id: String,
    pub name: String,
    /// Recalculé automatiquement à partir des durées + overlap_next, jamais édité directement.
    pub start_time: f64,
    pub duration: f64,
    pub elements: Vec<Element>,
    pub transition_in: Option<Transition>,
    pub transition_out: Option<Transition>,
    /// Chevauchement temporel (secondes) avec la composition suivante, pour les fondus-enchaînés.
    pub overlap_next: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ElementBase {
    pub id: String,
    pub name: String,
    /// Temps relatif au début de la composition.
    pub start_time: f64,
    /// None = dure jusqu'à la fin de la composition.
    pub duration: Option<f64>,
    /// Pourcentage de la largeur du canvas (0-100).
    pub x: f64,
    /// Pourcentage de la hauteur du canvas (0-100).
    pub y: f64,
    /// Pourcentage de la largeur du canvas (0-100).
    pub width: f64,
    /// Pourcentage de la hauteur du canvas (0-100).
    pub height: f64,
    pub rotation: f64,
    pub animations: Vec<Animation>,
    /// Identifiant partagé par tous les éléments d'un même groupe (None = pas groupé).
    /// Sélectionner/déplacer un élément groupé agit sur tout le groupe (logique frontend
    /// uniquement, ne change rien au rendu).
    pub group_id: Option<String>,
    /// None = mode de fusion normal (source-over).
    pub blend_mode: Option<BlendMode>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Element {
    Text(TextElement),
    Image(ImageElement),
    Video(VideoElement),
    Shape(ShapeElement),
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct TextElement {
    #[serde(flatten)]
    pub base: ElementBase,
    pub content: String,
    pub alignment: TextAlign,
    pub vertical_alignment: VerticalAlign,
    pub color: String,
    pub background_color: Option<String>,
    /// Exprimé en `cqw` (% de la largeur du canvas) pour rester proportionnel quelle
    /// que soit la résolution du projet. None = taille automatique (auto-fit : la plus grande
    /// taille qui tient dans la boîte, voir `raster::FrameRenderer::autofit_font_size_px`).
    pub font_size: Option<f64>,
    pub font_family: Option<String>,
    pub font_weight: Option<FontWeight>,
    pub font_style: Option<FontStyle>,
    /// Exprimé en `cqw` (même unité que `font_size`), peut être négatif.
    pub letter_spacing: Option<f64>,
    /// Multiplicateur de la hauteur de ligne par défaut (1.0 = valeur actuelle du moteur).
    pub line_height: Option<f64>,
    /// Couleur (rgba) de l'ombre portée du texte, décalage fixe non configurable.
    pub text_shadow: Option<String>,
    pub underline: bool,
    pub strikethrough: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ImageElement {
    #[serde(flatten)]
    pub base: ElementBase,
    pub src: String,
    pub fit_mode: FitMode,
    pub background_color: Option<String>,
    pub image_pan: Option<ImagePan>,
    pub corner_radius: Option<f64>,
    pub border_color: Option<String>,
    pub border_width: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct VideoElement {
    #[serde(flatten)]
    pub base: ElementBase,
    pub src: String,
    pub fit_mode: FitMode,
    pub background_color: Option<String>,
    pub image_pan: Option<ImagePan>,
    /// Point d'entrée (secondes) dans le fichier source.
    pub video_offset: f64,
    pub corner_radius: Option<f64>,
    pub border_color: Option<String>,
    pub border_width: Option<f64>,
    /// 0.0 à 1.0, indépendant du volume global des pistes audio.
    pub volume: f64,
    /// Coupe le son embarqué de la vidéo (preview et export) sans toucher au réglage de
    /// `volume` — permet de réactiver le son au niveau précédent.
    /// `serde(default)` : champ ajouté après les premiers projets enregistrés, son absence
    /// dans un `project.json` existant vaut `false` (rétro-compatibilité).
    #[serde(default)]
    pub muted: bool,
    /// 1.0 = vitesse normale.
    pub playback_speed: f64,
    /// Si la source vidéo est plus courte que la durée active de l'élément : `true` la boucle,
    /// `false` fige sur la dernière frame. `serde(default)` : même raison que `muted`.
    #[serde(default)]
    pub loop_video: bool,
    /// Identifiant d'un filtre de couleur (`video_fx::filters`) ; `None` = aucun.
    #[serde(default)]
    pub color_filter: Option<String>,
    /// Zone de l'image source conservée ; `None` = toute l'image.
    #[serde(default)]
    pub crop: Option<crate::video_fx::VideoCrop>,
    /// Calques d'effet liés à la vidéo, chacun sur une plage de temps du clip.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<crate::video_layers::VideoLayer>>", optional)]
    pub layers: Vec<crate::video_layers::VideoLayer>,
    /// Fond vert : la couleur rendue transparente ; `None` = image entière.
    #[serde(default)]
    pub chroma_key: Option<Box<crate::chroma::ChromaKey>>,
    /// Sous-titre associé à la vidéo ; affiché sur la scène s'il est activé.
    #[serde(default)]
    pub subtitles: Option<LinkedSubtitles>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ShapeElement {
    #[serde(flatten)]
    pub base: ElementBase,
    pub shape_type: ShapeType,
    pub fill: String,
    pub stroke: String,
    pub stroke_width: f64,
    pub border_radius: Option<f64>,
    /// Longueur (px logiques) des tirets ; None = trait plein.
    pub stroke_dash: Option<f64>,
    /// Seconde couleur : si présente, `fill` devient un dégradé linéaire vers `gradient_to`.
    pub gradient_to: Option<String>,
    /// Degrés, 0 = gauche→droite. Ignoré si `gradient_to` est None.
    pub gradient_angle: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AudioTrack {
    pub id: String,
    pub name: String,
    pub src: String,
    /// Absolu sur la timeline globale du projet (les pistes ne sont pas rattachées à une
    /// scène et peuvent en couvrir plusieurs).
    pub start_time: f64,
    /// None = joue jusqu'à la fin du projet.
    pub duration: Option<f64>,
    pub volume: f64,
    pub audio_offset: f64,
    /// Durée (secondes) du fondu d'entrée.
    pub fade_in: f64,
    /// Durée (secondes) du fondu de sortie.
    pub fade_out: f64,
    pub muted: bool,
    /// Si au moins une piste du projet a `solo = true`, seules les pistes solo sont audibles.
    pub solo: bool,
    /// Vitesse de lecture (1.0 = normale), la hauteur du son est conservée. `duration` reste
    /// exprimée en temps de timeline : à 2×, une piste de 5 s consomme 10 s de source.
    #[serde(default = "default_speed")]
    pub speed: f64,
    /// Courbe des fondus d'entrée et de sortie.
    #[serde(default)]
    pub fade_curve: FadeCurve,
    /// Filtre passe-bas / passe-haut / passe-bande appliqué à la piste.
    #[serde(default)]
    pub filter: Option<AudioFilter>,
    /// Baisse (dB) de la piste tant qu'un autre son (autre piste, son d'une vidéo) se fait
    /// entendre ; 0 = jamais baissée.
    #[serde(default)]
    pub duck_db: f64,
    /// Sous-titre associé à la piste ; affiché sur les scènes s'il est activé.
    #[serde(default)]
    pub subtitles: Option<LinkedSubtitles>,
}

/// Une réplique, en secondes dans le temps du média.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LinkedCue {
    pub start: f64,
    pub end: f64,
    pub text: String,
}

/// Le sous-titre d'une vidéo ou d'une piste audio : il suit le média sur la timeline.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LinkedSubtitles {
    pub enabled: bool,
    pub cues: Vec<LinkedCue>,
    pub font_size: f64,
    pub color: String,
    /// `top`, `middle` ou `bottom`.
    pub position: String,
}

fn default_speed() -> f64 {
    1.0
}

/// Forme des fondus : linéaire, ou « equal-power » (quart de sinus) qui garde une énergie
/// perçue constante lors d'un enchaînement.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "kebab-case")]
pub enum FadeCurve {
    #[default]
    Linear,
    EqualPower,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "kebab-case")]
pub enum AudioFilterKind {
    LowPass,
    HighPass,
    BandPass,
}

/// Filtre IIR d'une piste audio. `slope` (12, 24, 36 ou 48 dB/octave) ne concerne que les
/// passe-bas et passe-haut (cascades de Butterworth) ; `q` ne concerne que le passe-bande.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AudioFilter {
    pub kind: AudioFilterKind,
    /// Fréquence de coupure ou centrale, en Hz.
    pub frequency: f64,
    pub slope: u32,
    pub q: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "kebab-case")]
pub enum BlendMode {
    Normal,
    Multiply,
    Screen,
    Overlay,
    Darken,
    Lighten,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Animation {
    pub animation_type: AnimationType,
    pub direction: AnimationDirection,
    pub duration: f64,
    pub easing: Easing,
    pub with_fade: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Transition {
    pub transition_type: TransitionType,
    pub duration: f64,
    pub easing: Easing,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ImagePan {
    pub pan_type: ImagePanType,
    /// 0.0 à 1.0
    pub intensity: f64,
    /// Portion du mouvement (0..1) que couvre la durée de l'élément : 0 → 1 par défaut. Couper un
    /// clip en deux donne à chaque moitié sa part du mouvement, pour qu'il reste continu au
    /// point de coupe au lieu de repartir de zéro.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub progress_start: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub progress_end: Option<f64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum ImagePanType {
    ZoomIn,
    ZoomOut,
    PanLeft,
    PanRight,
    PanUp,
    PanDown,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "kebab-case")]
pub enum FitMode {
    FitHeight,
    FitWidth,
    FitLargest,
    Cover,
    Stretch,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum ShapeType {
    Rectangle,
    Ellipse,
    Triangle,
    Line,
    Arrow,
    Star,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "lowercase")]
pub enum TextAlign {
    Left,
    Center,
    Right,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "lowercase")]
pub enum VerticalAlign {
    Top,
    Middle,
    Bottom,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "lowercase")]
pub enum FontWeight {
    Normal,
    Bold,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "lowercase")]
pub enum FontStyle {
    Normal,
    Italic,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum AnimationDirection {
    In,
    Out,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "kebab-case")]
pub enum AnimationType {
    Fade,
    SlideLeft,
    SlideRight,
    SlideUp,
    SlideDown,
    ZoomIn,
    ZoomOut,
    Rotate,
    Flip,
    Blur,
    FadeUp,
    FadeDown,
    FadeLeft,
    FadeRight,
    SkewLeft,
    SkewRight,
    Roll,
    Spin,
    Bounce,
    Drop,
    /// Réservé au texte.
    Typewriter,
    /// Réservé au texte.
    WordReveal,
    /// Réservé au texte.
    LineReveal,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "kebab-case")]
pub enum TransitionType {
    SlideLeft,
    SlideRight,
    SlideUp,
    SlideDown,
    Zoom,
    FlipH,
    FlipV,
    RotateCw,
    RotateCcw,
    Blur,
    WipeLeft,
    WipeRight,
    WipeUp,
    WipeDown,
    Fade,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "kebab-case")]
pub enum Easing {
    Linear,
    Power1In,
    Power1Out,
    Power1InOut,
    Power2In,
    Power2Out,
    Power2InOut,
    Power3In,
    Power3Out,
    Power3InOut,
    Bounce,
}

impl Element {
    pub fn base(&self) -> &ElementBase {
        match self {
            Element::Text(e) => &e.base,
            Element::Image(e) => &e.base,
            Element::Video(e) => &e.base,
            Element::Shape(e) => &e.base,
        }
    }

    pub fn base_mut(&mut self) -> &mut ElementBase {
        match self {
            Element::Text(e) => &mut e.base,
            Element::Image(e) => &mut e.base,
            Element::Video(e) => &mut e.base,
            Element::Shape(e) => &mut e.base,
        }
    }
}
