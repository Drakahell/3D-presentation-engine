// The Earth's real maps (assets/, NASA, public domain; sources in SCRIPT.md),
// for the engine's planets (PlanetMaps). loadTexture shares a texture per URL,
// so scenes can ask for the same maps.
import { loadTexture, type Gfx, type PlanetMaps } from '@engine';
import earthDay from '../assets/earth-day.jpg?url';
import earthNight from '../assets/earth-night.jpg?url';
import earthWater from '../assets/earth-water.png?url';

/** The Earth: Blue Marble NG albedo, a water mask, Black Marble city lights. */
export async function earthMaps(gfx: Gfx): Promise<PlanetMaps> {
  const [day, water, night] = await Promise.all([loadTexture(gfx, earthDay, { srgb: true }), loadTexture(gfx, earthWater), loadTexture(gfx, earthNight, { srgb: true })]);
  return { day, water, night };
}
