import Robot from "./Robot";

/** The owner's picture, or the robot when there is none. A ring pulses while it answers. */
export default function Avatar({ src, talking = false }: { src: string | undefined; talking?: boolean }) {
  if (!src) return <Robot talking={talking} />;
  return (
    <span className={`avatar${talking ? " talking" : ""}`} data-gaze>
      <img src={src} alt="" width="460" height="460" />
    </span>
  );
}
