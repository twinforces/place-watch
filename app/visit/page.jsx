export const metadata = {
  title: "What to do on a visit · Place Watch",
  description:
    "How to film a mailbox storefront so the filings can be matched to the room.",
};

export default function VisitPage() {
  return (
    <div className="visit-page">
      <header className="bar">
        <div>
          <h1>
            <a href="/">Place Watch</a>
          </h1>
          <nav className="views" aria-label="Map view">
            <a href="/#places">Places</a>
            <a href="/#votes">Votes</a>
            <a href="/visit" className="on">
              Visit
            </a>
          </nav>
        </div>
      </header>
      <article className="visit-doc">
        <h2>What to do on a visit</h2>
        <p className="visit-rule">
          Stay on the public side of the counter. Do not open mail, do not shoot
          other people’s packages or IDs, and do not go in the back.
        </p>
        <h3>What I want on video</h3>
        <ol>
          <li>
            The whole storefront, with the street number in frame, then a slow
            pan of the neighbors so it is obvious what kind of building this is.
            Street View already has a still of this block. A person filming it
            is a different level of evidence: it shows the sign, the hours, and
            the neighbors as they are that day, not whenever the car last drove
            by. If a parking lot sits over the building, film that so it is
            obvious there are no secret offices.
          </li>
          <li>
            The door sign: hours, “private mailbox,” CMRA, or Form 1583. If none
            of that is posted, film the door so that absence is clear.
          </li>
          <li>
            Whether the lights are on and someone is actually working the
            counter. Say the date and time out loud.
          </li>
          <li>
            The box wall, from the customer side. Count the boxes and show the
            numbering: real suite doors, or a grid of boxes labeled suite, unit,
            or PMB.
          </li>
          <li>
            A close pan of whether those boxes look used. Mail in them, or a
            wall of empty slots.
          </li>
          <li>
            Any posted directory of business names. That is the list to compare
            with the filings.
          </li>
          <li>
            The counter itself: scale, tape, carrier drop boxes, or a title-loan
            appraisal setup. Film what is there.
          </li>
          <li>
            One wide shot of the whole room, so you can see it is one counter
            and a box wall, not a hallway of offices.
          </li>
        </ol>
        <p>
          The question is simple. Do the suite numbers in the filings exist as
          rooms, or are they slots on a mailbox wall?
        </p>
        <p>
          That footage is what lets us match the filings to the room and tee the
          sketchy ones up for the government to investigate. I have a couple of
          ways to escalate after that.
        </p>
      </article>
    </div>
  );
}
