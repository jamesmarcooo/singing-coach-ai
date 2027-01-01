import { en } from "../../i18n/en";

export function Home() {
  return (
    <nav className="actions">
      <a className="button" href="#/practice">
        {en.homeFreePractice}
      </a>
      <a className="button secondary" href="#/settings">
        {en.homeSettings}
      </a>
      <a className="button secondary" href="#/welcome">
        {en.homeRedoFirstRun}
      </a>
    </nav>
  );
}
