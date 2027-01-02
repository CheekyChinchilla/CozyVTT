/**
 * What the server says where something of its own went wrong: what failed, and
 * what to do next. The pages show it as it is sent.
 *
 * A change that failed may have been made all the same, where the database was
 * lost as it was saved. A change that can be made twice over with no harm says
 * to try again. One that would then be there twice says to look first, with
 * MAY_BE_MADE or words of its own.
 */
export const failedTo = (what: string, next = 'Try again in a moment.'): string => `Failed to ${what}. ${next}`;

/** What to do after a failure to make something that trying again would make twice. */
export const MAY_BE_MADE = 'It may have been made all the same, so look for it before you try again.';
