import { en } from "../../i18n/en";
import { navigate } from "../navigate";

/** Renders `*word*` as emphasis. */
function emphasised(text: string) {
  return text.split("*").map((part, i) => (i % 2 ? <em key={i}>{part}</em> : part));
}

export function Welcome() {
  return (
    <section className="card">
      <h2>{en.welcomeTitle}</h2>
      <p>{emphasised(en.welcomeBody)}</p>
      <button type="button" onClick={() => navigate("#/mic-check")}>
        {en.letsStart}
      </button>
    </section>
  );
}
