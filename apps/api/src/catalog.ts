export const CATEGORIES = ["excavator", "lift", "loader", "compactor", "generator", "scaffold", "concrete", "trailer"] as const;
export const CITIES: Record<string, [lat: number, lng: number]> = {
  Köln: [50.9375, 6.9603], Düsseldorf: [51.2277, 6.7735], Bonn: [50.7374, 7.0982], Dortmund: [51.5136, 7.4653], Aachen: [50.7753, 6.0839],
  Frankfurt: [50.1109, 8.6821], Stuttgart: [48.7758, 9.1829], München: [48.1351, 11.582], Hamburg: [53.5511, 9.9937], Berlin: [52.52, 13.405], Leipzig: [51.3397, 12.3731], Hannover: [52.3759, 9.732],
};
/** Distance in km as SQL, between an org's position (alias o) and parameters $lat/$lng. */
export const distanceSql = (lat: string, lng: string) =>
  `(6371 * 2 * asin(least(1, sqrt(power(sin(radians(o.lat - ${lat}) / 2), 2) + cos(radians(${lat})) * cos(radians(o.lat)) * power(sin(radians(o.lng - ${lng}) / 2), 2)))))`;
