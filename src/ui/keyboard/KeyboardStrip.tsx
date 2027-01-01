import { en } from "../../i18n/en";
import { keyboardLayout, type KeyCell } from "./layout";

const WHITE_HEIGHT = 100;
const BLACK_HEIGHT = 62;
/** Label baselines: white keys on the first line, black keys on a second, so they never collide. */
const WHITE_LABEL_Y = 117;
const BLACK_LABEL_Y = 135;
const HEIGHT = 140;
/** The faintest a banded key gets from heat, so its band colour still shows. */
const HEAT_FLOOR = 0.4;

function Key({ cell }: { cell: KeyCell }) {
  // Heat is opacity, and only on banded keys: an unmarked key has nothing to fade.
  const opacity =
    cell.heat !== null && cell.band !== "none"
      ? HEAT_FLOOR + (1 - HEAT_FLOOR) * cell.heat
      : undefined;
  return (
    <rect
      className={`key ${cell.black ? "black" : "white"} ${cell.band}`}
      data-midi={cell.midi}
      data-band={cell.band}
      x={cell.x}
      y={0}
      width={cell.width}
      height={cell.black ? BLACK_HEIGHT : WHITE_HEIGHT}
      rx={2}
      fillOpacity={opacity}
    />
  );
}

/**
 * The M8 piano-keyboard strip: comfortable range solid, full range light, heat as opacity. No red
 * anywhere (spec §3.4); the colours are in styles.css.
 */
export function KeyboardStrip({
  comfortableLabel = en.rangeLegendComfortable,
  ...props
}: Parameters<typeof keyboardLayout>[0] & {
  /** The legend's words for the solid keys. */
  comfortableLabel?: string;
}) {
  const cells = keyboardLayout(props);
  const legend = [
    { band: "comfortable", label: comfortableLabel },
    { band: "full", label: en.rangeLegendFull },
  ].filter(({ band }) => cells.some((c) => c.band === band));
  return (
    <figure className="keyboard-strip">
      <svg
        viewBox={`-1 -1 ${props.width + 2} ${HEIGHT + 2}`}
        role="img"
        aria-label={en.rangeStripLabel}
      >
        {/* White keys first, so the black keys sit on top. */}
        {[...cells.filter((c) => !c.black), ...cells.filter((c) => c.black)].map((c) => (
          <Key key={c.midi} cell={c} />
        ))}
        {cells.map(
          (c) =>
            c.label !== null && (
              <text key={c.midi} x={c.x + c.width / 2} y={c.black ? BLACK_LABEL_Y : WHITE_LABEL_Y}>
                {c.label}
              </text>
            ),
        )}
      </svg>
      {legend.length > 0 && (
        <figcaption>
          {legend.map(({ band, label }) => (
            <span key={band}>
              <span className={`swatch ${band}`} aria-hidden="true" />
              {label}
            </span>
          ))}
        </figcaption>
      )}
    </figure>
  );
}
