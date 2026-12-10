/**
 * The nearest town the server sends with a reverse lookup when there is no street address (or the
 * address service is slow or off). Same words and rules as the website, from @rio-gps/core:
 * "London, ON", "Near London, ON", "8 km W of Woodstock, ON", always in the company's unit.
 */
export { townText, distanceUnit, NO_PLACE_TEXT, placeText, type NearTown, type DistanceUnit } from "@rio-gps/core/place-text";
