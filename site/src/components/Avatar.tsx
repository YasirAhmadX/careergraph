import Robot from "./Robot";

/** The owner's drawing or picture, or the robot when there is neither. A ring pulses while it answers. */
export default function Avatar({ src, drawing, talking = false }: { src: string | undefined; drawing: string | undefined; talking?: boolean }) {
  if (!src) return <Robot talking={talking} />;
  const name = `avatar${talking ? " talking" : ""}`;
  // A drawing is part of the page, so that its eyes and mouth can move. It is the owner's own file.
  if (drawing) return <span className={name} data-gaze aria-hidden="true" dangerouslySetInnerHTML={{ __html: drawing }} />;
  return (
    <span className={name} data-gaze>
      <img src={src} alt="" width="460" height="460" />
    </span>
  );
}
