import { addDays } from "@office/shared";
import { aloud, type DemoDays } from "./content.js";

/**
 * What Theo and Priya say in the demo's meeting (demo/cast.ts). Each line gives Ada something to
 * find: a task done, a date moved and why, another date, a promise to the customer. The last is
 * for the visitor to decide, in their own words. The words are scripted; the notes are not.
 */
export type Colleague = "lead" | "member";
export type Line = { by: Colleague; text: string };
export type Script = { opening: Line[]; question: Line; answered: Line; unanswered: Line; closing: Line };

export function script(days: DemoDays, visitor: string): Script {
  const theo = (text: string): Line => ({ by: "lead", text });
  const priya = (text: string): Line => ({ by: "member", text });
  return {
    opening: [
      theo(`Hi ${visitor}, good that you could join. Two things on Acme's website, then one on Initech.`),
      priya("Acme's payment provider finally answered. The checkout redirect is fixed and tested, so that task is done."),
      theo(`Great. Acme also asked for one more week, because their spring campaign only starts on ${aloud(addDays(days.goLiveAsked, 4))}. Let's move Go-live from ${aloud(days.goLive)} to ${aloud(days.goLiveAsked)}.`),
      priya(`Agreed. Then I will have the launch checklist ready by ${aloud(addDays(days.checklist, 7))}.`),
      theo(`And I will send Alex at Acme a link to the test shop by ${aloud(addDays(days.signOff, 8))}.`),
    ],
    question: theo(`${visitor}, the last one is yours. Initech asked to move the support team's training from ${aloud(days.training)} to ${aloud(addDays(days.training, 7))}. Shall we?`),
    answered: priya("Noted, thank you."),
    unanswered: theo("No rush, we can settle that one another day."),
    closing: theo("That was all from us. Once you leave the call, Ada writes the notes."),
  };
}

/** What they answer to a message: the truth, once. */
export const reply = (name: string): string =>
  `I'm ${name}, one of the two scripted colleagues in this demo, so I can't chat. Ada can: ask her what you wanted to ask me.`;

/** Theo, in the team's chat, when the notes are saved. */
export const notesAreIn = (proposals: number): string =>
  proposals ? `The notes from our Acme call are in, with ${proposals} proposed change${proposals === 1 ? "" : "s"}. Nothing changes until one of us approves it: see Approvals.` : "The notes from our Acme call are in: see Meetings.";
