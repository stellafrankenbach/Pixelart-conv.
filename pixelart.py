"""Photo to pixel art converter.

Usage examples:
    python pixelart.py photo.jpg
    python pixelart.py photo.jpg --size 12 --colors 16
    python pixelart.py photo.jpg --size 8 --palette gameboy --compare
    python pixelart.py my_photos/ --size 10 --colors 16 --compare
    python pixelart.py --list-palettes
"""

import argparse
import sys
from pathlib import Path

from PIL import Image, ImageDraw

DEFAULT_PIXEL_SIZE = 10
DEFAULT_COLORS = 0  # 0 = keep all colors
IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".bmp", ".webp", ".gif"}

# Retro color palettes as lists of (R, G, B)
PALETTES = {
    "gameboy": [(15, 56, 15), (48, 98, 48), (139, 172, 15), (155, 188, 15)],
    "cga": [(0, 0, 0), (85, 255, 255), (255, 85, 255), (255, 255, 255)],
    "grayscale": [(0, 0, 0), (85, 85, 85), (170, 170, 170), (255, 255, 255)],
    "sepia": [(43, 29, 14), (112, 66, 20), (176, 131, 80), (235, 211, 170)],
    "pico8": [
        (0, 0, 0), (29, 43, 83), (126, 37, 83), (0, 135, 81),
        (171, 82, 54), (95, 87, 79), (194, 195, 199), (255, 241, 232),
        (255, 0, 77), (255, 163, 0), (255, 236, 39), (0, 228, 54),
        (41, 173, 255), (131, 118, 156), (255, 119, 168), (255, 204, 170),
    ],
}


def load_image(path):
    """Open an image file and convert it to RGB."""
    path = Path(path)
    if not path.is_file():
        raise FileNotFoundError(f"file not found: {path}")
    try:
        img = Image.open(path)
        return img.convert("RGB")
    except OSError:
        raise ValueError(f"could not read '{path}' as an image")


def pixelate(img, pixel_size):
    """Shrink the image, then scale it back up with hard edges."""
    small_size = (
        max(1, img.width // pixel_size),
        max(1, img.height // pixel_size),
    )
    small = img.resize(small_size, Image.Resampling.BILINEAR)
    return small.resize(img.size, Image.Resampling.NEAREST)


def reduce_colors(img, colors):
    """Reduce the image to a limited number of colors."""
    return img.quantize(colors=colors).convert("RGB")


def apply_palette(img, palette_name):
    """Map every pixel to the closest color of a retro palette."""
    colors = PALETTES[palette_name]
    flat = [value for color in colors for value in color]
    # Pad to 256 entries by repeating the last color, so no unwanted
    # black entries sneak into the palette.
    flat += list(colors[-1]) * (256 - len(colors))
    palette_img = Image.new("P", (1, 1))
    palette_img.putpalette(flat)
    return img.quantize(palette=palette_img, dither=0).convert("RGB")


def make_comparison(before, after):
    """Create one image with the original and the result side by side."""
    label_height = 36
    gap = 20
    width = before.width + after.width + gap * 3
    height = max(before.height, after.height) + label_height + gap * 2
    canvas = Image.new("RGB", (width, height), (245, 245, 245))
    draw = ImageDraw.Draw(canvas)

    draw.text((gap, gap // 2 + 4), "Before", fill=(30, 30, 30))
    draw.text((before.width + gap * 2, gap // 2 + 4), "After", fill=(30, 30, 30))

    top = label_height + gap // 2
    canvas.paste(before, (gap, top))
    canvas.paste(after, (before.width + gap * 2, top))
    return canvas


def process_file(input_path, output_path, size, colors, palette, compare):
    """Convert one image and save the result (and optional comparison)."""
    original = load_image(input_path)

    result = pixelate(original, size)
    if palette:
        result = apply_palette(result, palette)
    elif colors:
        result = reduce_colors(result, colors)

    output_path = Path(output_path)
    result.save(output_path)
    print(f"Saved: {output_path}")

    if compare:
        compare_path = output_path.with_name(
            output_path.stem.removesuffix("_pixel") + "_compare.png"
        )
        make_comparison(original, result).save(compare_path)
        print(f"Saved: {compare_path}")


def parse_args():
    parser = argparse.ArgumentParser(
        description="Convert photos into retro-style pixel art."
    )
    parser.add_argument(
        "input",
        nargs="?",
        help="path to an image file or to a folder with images",
    )
    parser.add_argument(
        "-s", "--size",
        type=int,
        default=DEFAULT_PIXEL_SIZE,
        help="pixel block size: small = fine, large = coarse (default: 10)",
    )
    parser.add_argument(
        "-c", "--colors",
        type=int,
        default=DEFAULT_COLORS,
        help="reduce to this many colors, 2-256 (default: keep all)",
    )
    parser.add_argument(
        "-p", "--palette",
        choices=sorted(PALETTES),
        help="use a retro palette instead of --colors",
    )
    parser.add_argument(
        "--compare",
        action="store_true",
        help="also save a before/after comparison image",
    )
    parser.add_argument(
        "-o", "--output",
        help="output file name (single image) or output folder (batch)",
    )
    parser.add_argument(
        "--list-palettes",
        action="store_true",
        help="show the available retro palettes and exit",
    )
    return parser.parse_args()


def main():
    args = parse_args()

    if args.list_palettes:
        for name, colors in sorted(PALETTES.items()):
            print(f"{name}: {len(colors)} colors")
        return

    if not args.input:
        sys.exit("Error: please provide an image file or a folder.")
    if args.size < 1:
        sys.exit("Error: --size must be at least 1.")
    if args.colors != 0 and not 2 <= args.colors <= 256:
        sys.exit("Error: --colors must be between 2 and 256.")
    if args.palette and args.colors:
        sys.exit("Error: use either --palette or --colors, not both.")

    input_path = Path(args.input)
    settings = (args.size, args.colors, args.palette, args.compare)

    # Batch mode: the input is a folder
    if input_path.is_dir():
        files = sorted(
            f for f in input_path.iterdir()
            if f.suffix.lower() in IMAGE_EXTENSIONS
        )
        if not files:
            sys.exit(f"Error: no images found in '{input_path}'.")

        output_dir = Path(args.output) if args.output else input_path / "pixel_output"
        output_dir.mkdir(parents=True, exist_ok=True)

        failed = 0
        for file in files:
            try:
                process_file(file, output_dir / f"{file.stem}_pixel.png", *settings)
            except (FileNotFoundError, ValueError) as error:
                print(f"Skipped {file.name}: {error}")
                failed += 1
        print(f"Done: {len(files) - failed} of {len(files)} images converted.")
        return

    # Single image mode
    if args.output:
        output_path = Path(args.output)
    else:
        output_path = input_path.with_name(f"{input_path.stem}_pixel.png")

    try:
        process_file(input_path, output_path, *settings)
    except (FileNotFoundError, ValueError) as error:
        sys.exit(f"Error: {error}")


if __name__ == "__main__":
    main()
