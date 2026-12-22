/** Small drawings of what the three AI actions do. Decoration, so hidden from screen readers. */

const note = (x: number, y: number, fill: string) => (
  <rect key={`${x}-${y}`} x={x} y={y} width="26" height="22" rx="3" fill={fill} />
);
const [YELLOW, PINK, BLUE] = ["#FDE68A", "#FBCFE8", "#BFDBFE"];

const Group = () => (
  <svg viewBox="0 0 220 110" aria-hidden="true">
    {note(8, 14, BLUE)}
    {note(44, 42, PINK)}
    {note(14, 72, PINK)}
    {note(58, 8, BLUE)}
    <path
      d="M92 55h18m-6-6 6 6-6 6"
      className="fill-none stroke-muted-foreground"
      strokeWidth="2"
    />
    <rect x="126" y="6" width="86" height="44" rx="5" className="fill-card stroke-border" />
    <rect x="126" y="60" width="86" height="44" rx="5" className="fill-card stroke-border" />
    {note(138, 17, BLUE)}
    {note(172, 17, BLUE)}
    {note(138, 71, PINK)}
    {note(172, 71, PINK)}
  </svg>
);

const Diagram = () => (
  <svg viewBox="0 0 220 110" aria-hidden="true">
    <path
      d="M66 55h26M144 55h10V26h10M154 55v29h10"
      className="fill-none stroke-muted-foreground"
      strokeWidth="2"
    />
    {[
      [14, 40],
      [92, 40],
      [164, 11],
      [164, 69],
    ].map(([x, y]) => (
      <rect
        key={`${x}-${y}`}
        x={x}
        y={y}
        width="52"
        height="30"
        rx="4"
        className="fill-card stroke-primary"
        strokeWidth="1.5"
      />
    ))}
  </svg>
);

const Summary = () => (
  <svg viewBox="0 0 220 110" aria-hidden="true">
    {note(8, 14, YELLOW)}
    {note(8, 44, BLUE)}
    {note(8, 74, PINK)}
    <path
      d="M46 55h18m-6-6 6 6-6 6"
      className="fill-none stroke-muted-foreground"
      strokeWidth="2"
    />
    <rect x="80" y="6" width="132" height="98" rx="5" className="fill-card stroke-border" />
    {[18, 30, 42].map((y, i) => (
      <rect
        key={y}
        x="92"
        y={y}
        width={[108, 96, 60][i]}
        height="5"
        rx="2.5"
        className="fill-muted"
      />
    ))}
    {[60, 76].map((y) => (
      <g key={y}>
        <rect
          x="92"
          y={y}
          width="9"
          height="9"
          rx="2"
          className="fill-none stroke-primary"
          strokeWidth="1.5"
        />
        <rect x="108" y={y + 2} width="82" height="5" rx="2.5" className="fill-muted" />
      </g>
    ))}
  </svg>
);

export const FACILITATOR = [
  {
    title: "Group the notes",
    text: "It finds the themes in a full board and proposes groups. The words on your notes stay as they are.",
    drawing: <Group />,
  },
  {
    title: "Draw the diagram",
    text: "Describe a system or select some notes. You get boxes and arrows that you can edit like any other object.",
    drawing: <Diagram />,
  },
  {
    title: "Write the summary",
    text: "Themes, decisions, action items and open questions, each with links to the notes it comes from.",
    drawing: <Summary />,
  },
];
