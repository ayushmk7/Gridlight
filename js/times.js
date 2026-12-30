// Time-of-day keyframes; golden.js and bluehour.js own golden and dusk. Fields are listed in PLAN.md "Sky and light".
// Dawn: cool pink from the east, the city still half asleep.
export const dawn = {
  hour: 6, sunAz: 84, sunEl: 5, sunColor: '#ff9f9a', sunIntensity: 2.3, hemiSky: '#8f9fd2', hemiGround: '#6c6078', hemiIntensity: 1.25,
  skyTop: '#41609f', skyHorizon: '#ecb0b4', fogColor: '#b9a2bd', fogDensity: 0.00055, exposure: 0.95, uNight: 0.4,
};
// Morning: crisp, low, pale gold sun; long shadows, clean blue fill.
export const morning = {
  hour: 8.5, sunAz: 110, sunEl: 25, sunColor: '#ffe3b8', sunIntensity: 3.7, hemiSky: '#b2c8e8', hemiGround: '#958a7d', hemiIntensity: 2.4,
  skyTop: '#2f70c4', skyHorizon: '#c6d8e6', fogColor: '#b4c8da', fogDensity: 0.00034, exposure: 0.84, uNight: 0,
};
// Noon: neutral and high, deepest sky of the day.
export const noon = {
  hour: 12.5, sunAz: 195, sunEl: 60, sunColor: '#fff6ea', sunIntensity: 3.7, hemiSky: '#bccde4', hemiGround: '#a1978a', hemiIntensity: 2.9,
  skyTop: '#205fb8', skyHorizon: '#a6c8e4', fogColor: '#a2bfd8', fogDensity: 0.00026, exposure: 0.8, uNight: 0,
};
// Afterglow: the sun just under the roofs across the river. A mauve bridge between the peach of sunset and the blue hour.
export const afterglow = {
  hour: 19.25, sunAz: 274, sunEl: -2, sunColor: '#ff8a5e', sunIntensity: 2, hemiSky: '#7384bd', hemiGround: '#544a58', hemiIntensity: 1.3,
  skyTop: '#2b4f94', skyHorizon: '#b58f9c', fogColor: '#7f7c9c', fogDensity: 0.00038, exposure: 0.93, uNight: 0.5, uGolden: 0.3, uBlue: 0.45,
};
// Night: the "sun" is the moon. Deep navy, with enough blue fill to keep the walls readable.
export const night = {
  hour: 0, sunAz: 150, sunEl: 46, sunColor: '#a9c0ff', sunIntensity: 0.85, hemiSky: '#4d6296', hemiGround: '#3d3842', hemiIntensity: 1.9,
  skyTop: '#060d24', skyHorizon: '#1f2b50', fogColor: '#18213f', fogDensity: 0.00045, exposure: 1.08, uNight: 1,
};
