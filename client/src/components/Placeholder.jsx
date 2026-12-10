export default function Placeholder({ title, children }) {
  return (
    <section>
      <h1>{title}</h1>
      <p>{children ?? 'This page is not built yet.'}</p>
    </section>
  );
}
