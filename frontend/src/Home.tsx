import { inPage } from "@server";

const SCREENS = [
  { link: "#/guest", title: "Guest app", text: "Book a table and see when to leave." },
  { link: "#/restaurant", title: "Restaurant dashboard", text: "See tonight's bookings and answer delays." },
  { link: "#/admin", title: "Administrator", text: "Check consent records and manage accounts." },
];

/** The first page. On GitHub Pages the backend starts in the background meanwhile. */
export function Home({ ready, error }: { ready: boolean; error?: string }) {
  return (
    <div className="home">
      <header>
        <div>
          <p className="name">FlowSync</p>
          <h1>Arrive on time,<br /> or let the restaurant know.</h1>
          <p className="lead">
            FlowSync tells you when to leave for your table. If you run late, the restaurant hears about it only if you agree.
          </p>
          <a className="start" href="#/demo">Start the demo</a>
          <p>Shows the guest and the restaurant side by side.</p>
          {error ? (
            <p className="error" role="alert">{error}</p>
          ) : (
            inPage && <p role="status">{ready ? "The demo is ready." : "Getting the demo ready. The first visit can take up to half a minute."}</p>
          )}
        </div>
      </header>
      <main>
        <h2>Or open one screen</h2>
        <ul>
          {SCREENS.map((screen) => (
            <li key={screen.link}>
              <a href={screen.link}><b>{screen.title}</b><span>{screen.text}</span></a>
            </li>
          ))}
        </ul>
        <p className="hint">
          Student project. All restaurants and guests are invented.
          {inPage && " Nothing you enter leaves your browser, except the start point of a trip, which goes to the maps service."}
        </p>
      </main>
    </div>
  );
}
