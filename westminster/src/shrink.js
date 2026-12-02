// a smaller copy of a picture, to save graphics memory on phones
export function shrink(img, max) {
  const k = max / Math.max(img.width, img.height); if (!max || k >= 1) return img;
  const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); return c;
}
