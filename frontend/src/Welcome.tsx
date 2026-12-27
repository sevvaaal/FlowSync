import type { ReactNode } from "react";
import { SIGN_IN, TryButton, type TrialProps } from "./Trial";

/** The first page: what FlowSync does, in four screens. Signing in has its own page. */
export function Welcome({ inPage, ...trial }: TrialProps & { inPage: boolean }) {
  return (
    <div className="welcome">
      <header>
        <b className="name">FlowSync</b>
        <a href={SIGN_IN}>Sign in</a>
      </header>
      <section className="hero">
        <h1><span>Running late for dinner?</span> <span>Keep your table.</span></h1>
        <p>Book a restaurant, and FlowSync tells you when to leave. If traffic makes you late, the restaurant can hold your table.</p>
        <div className="calls">
          <a className="button primary" href={SIGN_IN}>Get started</a>
          <TryButton role="guest" {...trial}>Try it without an account</TryButton>
        </div>
      </section>
      <ol className="shots" tabIndex={0} aria-label="How it works">
        <Shot title="Book a table" text="Choose a restaurant, a time, and where you start from.">
          <b>Moda Sofrası</b>
          <span>Today, 4 guests</span>
          <p className="shot-times"><i>19:45</i><i className="on">20:00</i><i>20:15</i></p>
          <span>From Maslak, by</span>
          <p className="shot-times"><i className="on">Car</i><i>Metro</i><i>Walk</i></p>
          <span>Arrive around 19:55</span>
          <i className="shot-button on">Book table</i>
        </Shot>
        <Shot title="Leave at the right time" text="We follow the traffic and remind you when to go.">
          <div className="shot-head sage"><span>Table at 20:00</span><strong>Leave at 19:19</strong></div>
          <svg viewBox="0 0 200 110">
            <path className="shot-water" d="M128 0C118 30 100 42 92 58C82 78 50 88 0 90V110H94C96 96 92 88 100 74C112 50 134 30 144 0Z" />
            <path className="shot-road" d="M66 18Q108 44 122 94" />
            <circle className="shot-you" cx="66" cy="18" r="6" /><circle className="shot-goal" cx="122" cy="94" r="7" />
          </svg>
          <span>Car, 36 min trip</span>
          <p className="shot-note"><b>19:17</b> Time to leave soon.</p>
        </Shot>
        <Shot title="Late? You decide" text="We ask before we tell the restaurant anything.">
          <div className="shot-head pink"><span>Table at 20:00</span><strong>36 min late</strong></div>
          <div className="shot-ask">
            <b>Tell the restaurant?</b>
            <span>They will see “arriving 20:36”.</span>
            <i className="shot-button on">Tell them</i>
            <i className="shot-button">Don’t tell</i>
          </div>
        </Shot>
        <Shot title="Your table is held" text="The restaurant sees the delay early and answers with one tap.">
          <b>Tonight’s bookings</b>
          <div className="shot-head pink"><span>Deniz A., 4 guests</span><strong>Arrives 20:36</strong></div>
          <i className="shot-button on">Hold 30 min longer</i>
          <i className="shot-button">Offer this time</i>
          <p className="shot-note"><b>20:30</b> Lara T., on time</p>
        </Shot>
      </ol>
      <section className="sees">
        <h2>What the restaurant sees</h2>
        <dl>
          <div className="yes"><dt>If you share</dt><dd>Your arrival time, and how late you are.</dd></div>
          <div><dt>If you don’t</dt><dd>Your booking, and nothing about the delay.</dd></div>
          <div><dt>Never</dt><dd>Where you are, or which way you take.</dd></div>
        </dl>
      </section>
      <section className="last">
        <h2>See it for yourself</h2>
        <p>The trial takes about a minute. You are on the way to dinner, and the traffic gets worse.</p>
        <div className="calls">
          <TryButton role="guest" {...trial}>Try it as a diner</TryButton>
          <TryButton role="staff" {...trial}>Try it as a restaurant</TryButton>
          <a href={SIGN_IN}>Sign in or create an account</a>
        </div>
      </section>
      <footer>
        <p>Student project. All restaurants and guests are invented.</p>
        {inPage && <p>Nothing you enter leaves your browser, except the start point of a trip, which goes to the maps service.</p>}
      </footer>
    </div>
  );
}

function Shot({ title, text, children }: { title: string; text: string; children: ReactNode }) {
  return (
    <li>
      <h2>{title}</h2>
      <p>{text}</p>
      <div className="shot" aria-hidden="true">{children}</div>
    </li>
  );
}
