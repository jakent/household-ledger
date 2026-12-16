import { localToday } from "@hl/shared";

/** Today's calendar date in the Household's time zone. */
export const todayIn = (timeZone: string) => localToday(new Date().toISOString(), timeZone);
