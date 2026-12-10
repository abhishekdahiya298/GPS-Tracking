/**
 * How a town reads on screen when there is no street address: "London, ON" when the spot is in
 * the town, "Near London, ON" close by, else "8 km W of Woodstock, ON". Always in the company's
 * unit (never by the country the truck is in), so a list never mixes km and mi. Shared with the
 * app through @rio-gps/core/place-text.
 */
export { townText, distanceUnit, NO_PLACE_TEXT } from "@rio-gps/core/place-text";
