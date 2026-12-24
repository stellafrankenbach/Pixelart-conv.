'use strict';

const byId = id => document.getElementById(id);

const files = byId('files');
const photos = byId('photos');
const size = byId('size');
const slider = byId('slider');
const palette = byId('palette');
const colors = byId('colors');
const colorSettings = byId('color-settings');
const swatches = byId('swatches');
const before = byId('before');
const after = byId('after');
const save = byId('save');
const compare = byId('compare');
const message = byId('status');

const palettes = {
  rose: [
    [56, 33, 52], [101, 55, 78], [151, 86, 116], [195, 133, 153],
    [227, 181, 195], [249, 222, 220], [255, 246, 236]
  ],
  gameboy: [
    [15, 56, 15], [48, 98, 48], [139, 172, 15], [155, 188, 15]
  ],
  cga: [
    [0, 0, 0], [85, 255, 255], [255, 85, 255], [255, 255, 255]
  ],
  grayscale: [
    [0, 0, 0], [85, 85, 85], [170, 170, 170], [255, 255, 255]
  ],
  sepia: [
    [43, 29, 14], [112, 66, 20], [176, 131, 80], [235, 211, 170]
  ],
  pico8: [
    [0, 0, 0], [29, 43, 83], [126, 37, 83], [0, 135, 81],
    [171, 82, 54], [95, 87, 79], [194, 195, 199], [255, 241, 232],
    [255, 0, 77], [255, 163, 0], [255, 236, 39], [0, 228, 54],
    [41, 173, 255], [131, 118, 156], [255, 119, 168], [255, 204, 170]
  ]
};

let active = null;
let latestRequest = 0;
let renderFrame = 0;

function resizeCanvas(canvas, width, height) {
  canvas.width = width;
  canvas.height = height;
  return canvas.getContext('2d');
}

// Für „Farben begrenzen“ eine Palette aus den Farben des Fotos bilden.
function makeImagePalette(data, count) {
  const histogram = new Map();

  for (let i = 0; i < data.length; i += 4) {
    const key = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
    histogram.set(key, (histogram.get(key) || 0) + 1);
  }

  const points = Array.from(histogram, ([key, weight]) => ({
    rgb: [key >> 16, (key >> 8) & 255, key & 255],
    weight
  }));

  function describe(group) {
    const min = [255, 255, 255];
    const max = [0, 0, 0];
    let weight = 0;

    for (const point of group) {
      weight += point.weight;
      point.rgb.forEach((value, channel) => {
        min[channel] = Math.min(min[channel], value);
        max[channel] = Math.max(max[channel], value);
      });
    }

    const ranges = max.map((value, channel) => value - min[channel]);
    const axis = ranges.indexOf(Math.max(...ranges));
    return { group, axis, weight, score: ranges[axis] * weight };
  }

  const boxes = [describe(points)];

  while (boxes.length < count) {
    boxes.sort((a, b) => b.score - a.score);
    const { group, axis, weight, score } = boxes[0];
    if (score === 0) break;

    group.sort((a, b) => a.rgb[axis] - b.rgb[axis]);

    let split = 1;
    let seen = group[0].weight;
    while (seen < weight / 2 && split < group.length - 1) {
      seen += group[split].weight;
      split++;
    }

    boxes.splice(0, 1, describe(group.slice(0, split)), describe(group.slice(split)));
  }

  return boxes.map(({ group, weight }) =>
    [0, 1, 2].map(channel => {
      const sum = group.reduce(
        (total, point) => total + point.rgb[channel] * point.weight, 0
      );
      return Math.round(sum / weight);
    })
  );
}

// Jede Bildfarbe durch die ähnlichste Farbe der Palette ersetzen.
function recolor(context, width, height, mode, count) {
  const pixels = context.getImageData(0, 0, width, height);
  const data = pixels.data;
  const choices = mode === 'custom' ? makeImagePalette(data, count) : palettes[mode];
  const cache = new Map();

  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const key = (r << 16) | (g << 8) | b;
    let chosen = cache.get(key);

    if (!chosen) {
      let smallestDistance = Infinity;

      for (const rgb of choices) {
        const distance = (rgb[0] - r) ** 2
          + (rgb[1] - g) ** 2
          + (rgb[2] - b) ** 2;

        if (distance < smallestDistance) {
          smallestDistance = distance;
          chosen = rgb;
        }
      }

      cache.set(key, chosen);
    }

    data.set(chosen, i);
  }

  context.putImageData(pixels, 0, 0);
}

function render() {
  if (!active) return;

  const block = Math.max(1, Math.min(10000, Math.trunc(Number(size.value) || 10)));
  const count = Math.max(2, Math.min(256, Math.trunc(Number(colors.value) || 16)));
  const width = before.width;
  const height = before.height;

  // Erst verkleinern, dann ohne Glättung auf die Ausgangsgrösse ziehen.
  const small = document.createElement('canvas');
  const smallWidth = Math.max(1, Math.floor(width / block));
  const smallHeight = Math.max(1, Math.floor(height / block));
  const smallContext = resizeCanvas(small, smallWidth, smallHeight);

  smallContext.drawImage(before, 0, 0, smallWidth, smallHeight);

  if (palette.value) {
    recolor(smallContext, smallWidth, smallHeight, palette.value, count);
  }

  const output = resizeCanvas(after, width, height);
  output.imageSmoothingEnabled = false;
  output.drawImage(small, 0, 0, width, height);
  after.hidden = false;

  message.textContent = `${active.name} · ${width} × ${height} px`;
  if (active.scaled) message.textContent += ' · Auf maximal 3.072 px verkleinert';
}

function scheduleRender() {
  cancelAnimationFrame(renderFrame);
  renderFrame = requestAnimationFrame(render);
}

function showImage(image, name) {
  const width = image.naturalWidth || image.width;
  const height = image.naturalHeight || image.height;
  const scale = Math.min(1, 3072 / Math.max(width, height));

  const context = resizeCanvas(
    before,
    Math.max(1, Math.round(width * scale)),
    Math.max(1, Math.round(height * scale))
  );

  context.fillStyle = '#000';
  context.fillRect(0, 0, before.width, before.height);
  context.drawImage(image, 0, 0, before.width, before.height);

  active = { name, scaled: scale < 1 };
  before.hidden = false;
  save.disabled = false;
  compare.disabled = false;
  render();
}

// Eine langsam ladende Datei darf eine neuere Auswahl nicht überschreiben.
async function openImage(url, name) {
  const request = ++latestRequest;
  active = null;
  before.hidden = after.hidden = true;
  save.disabled = compare.disabled = true;
  message.textContent = 'Foto wird geöffnet …';

  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    if (request === latestRequest) showImage(image, name);
  } catch {
    if (request === latestRequest) {
      message.textContent = `Dieses Foto konnte nicht geöffnet werden: ${name}`;
    }
  }
}

async function openSelectedPhoto() {
  const file = files.files[Number(photos.value)];
  if (!file) return;

  const url = URL.createObjectURL(file);
  try {
    await openImage(url, file.name);
  } finally {
    URL.revokeObjectURL(url);
  }
}

files.addEventListener('change', () => {
  if (!files.files.length) return;

  const options = Array.from(files.files, (file, index) => new Option(file.name, index));
  photos.replaceChildren(...options);
  photos.hidden = options.length < 2;
  openSelectedPhoto();
});

photos.addEventListener('change', openSelectedPhoto);

byId('portrait').addEventListener('click', () => {
  files.value = '';
  photos.hidden = true;
  openImage('portraet.jpg', 'Portraet.jpg');
});

// Die Abendlandschaft wird direkt im Browser gezeichnet.
function showLandscape() {
  latestRequest++;
  files.value = '';
  photos.hidden = true;

  const demo = document.createElement('canvas');
  const ctx = resizeCanvas(demo, 640, 400);

  const sky = ctx.createLinearGradient(0, 0, 0, 400);
  sky.addColorStop(0, '#262653');
  sky.addColorStop(0.7, '#ee846e');
  sky.addColorStop(1, '#302143');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, 640, 400);

  ctx.fillStyle = '#ffdc90';
  ctx.beginPath();
  ctx.arc(431, 159, 68, 0, Math.PI * 2);
  ctx.fill();

  function mountain(color, points) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(...points[0]);
    for (const point of points.slice(1)) ctx.lineTo(...point);
    ctx.closePath();
    ctx.fill();
  }

  mountain('#5a456c', [
    [0, 270], [125, 148], [280, 297], [385, 211],
    [506, 299], [640, 235], [640, 400], [0, 400]
  ]);

  mountain('#26263f', [
    [0, 310], [85, 253], [175, 325], [295, 241],
    [437, 338], [541, 264], [640, 335], [640, 400], [0, 400]
  ]);

  showImage(demo, 'Abendlandschaft.png');
}

byId('demo').addEventListener('click', showLandscape);

size.addEventListener('input', () => {
  slider.value = size.value;
  scheduleRender();
});

slider.addEventListener('input', () => {
  size.value = slider.value;
  scheduleRender();
});

colors.addEventListener('input', scheduleRender);

palette.addEventListener('change', () => {
  colorSettings.hidden = palette.value !== 'custom';

  const selected = palettes[palette.value] || [];
  swatches.hidden = selected.length === 0;
  swatches.replaceChildren(...selected.map(rgb => {
    const sample = document.createElement('span');
    sample.style.backgroundColor = `rgb(${rgb.join(',')})`;
    return sample;
  }));

  scheduleRender();
});

// PNG mit dem Namen des gewählten Fotos speichern.
function download(canvas, suffix) {
  const filename = active.name.replace(/\.[^.]+$/, '') + suffix + '.png';

  canvas.toBlob(blob => {
    if (!blob) {
      message.textContent = 'Die PNG-Datei konnte nicht erstellt werden.';
      return;
    }

    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();

    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }, 'image/png');
}

save.addEventListener('click', () => {
  render();
  download(after, '_pixel');
});

compare.addEventListener('click', () => {
  render();

  const combined = document.createElement('canvas');
  const width = before.width;
  const height = before.height;
  const ctx = resizeCanvas(combined, width * 2 + 60, height + 76);

  ctx.fillStyle = '#f5f5f5';
  ctx.fillRect(0, 0, combined.width, combined.height);
  ctx.fillStyle = '#1e1e1e';
  ctx.font = '16px system-ui';
  ctx.fillText('Original', 20, 29);
  ctx.fillText('Pixelbild', width + 40, 29);
  ctx.drawImage(before, 20, 46);
  ctx.drawImage(after, width + 40, 46);

  download(combined, '_compare');
});

showLandscape();