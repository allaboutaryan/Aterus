// Where to tap, drawn rather than only described. Aterus ships no images: nothing to fetch,
// no exception to the content rules, and no picture that can quietly stop matching the words
// beside it. So the picture is built from the same boxes and type as the rest of the app, and
// shows one thing -- the control to tap, in the place that browser keeps it. Safari puts its
// Share button along the bottom of an iPhone; Android browsers put their menu at the top right.
// The picture is decoration: it is hidden from a screen reader, and the caption and the written
// steps beside it carry every word of the meaning.
// The pointer moves to say "here". It stops for anyone who asked for less motion: base.css
// turns off every animation under prefers-reduced-motion, which test_tokens.cjs holds it to.
import {element} from './dom.js';

const SHAPES = {
  apple: {
    glyph: '↑',
    place: 'bottom',
    pointer: '▼',
    caption: 'Safari keeps Share at the bottom of the screen.',
  },
  android: {
    glyph: '⋮',
    place: 'top',
    pointer: '▲',
    caption: 'Your browser keeps its menu at the top right.',
  },
};

// A picture only where there is a phone to picture. A desktop browser, and a device Aterus
// cannot install on at all, get the words alone rather than a drawing of someone else's phone.
export function installPicture(platform) {
  const shape = SHAPES[platform];
  if (!shape) return null;
  const figure = element('figure', 'install-picture');
  const phone = element('div', 'install-phone ' + shape.place);
  phone.setAttribute('aria-hidden', 'true');
  const bar = element('div', 'install-bar');
  const key = element('span', 'install-key');
  key.append(element('span', 'install-glyph', shape.glyph), element('span', 'install-point', shape.pointer));
  bar.append(element('span', 'install-address', 'aterus'), key);
  const screen = element('div', 'install-screen');
  phone.append(...(shape.place === 'top' ? [bar, screen] : [screen, bar]));
  figure.append(phone, element('figcaption', 'install-caption', shape.caption));
  return figure;
}
