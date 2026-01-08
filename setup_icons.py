import shutil
import os
try:
    from PIL import Image
    has_pil = True
except ImportError:
    has_pil = False

source_path = r"C:/Users/ameyg/.gemini/antigravity/brain/d1aaa993-f7bb-40ea-a060-65a8d0500221/yourlens_icon_1767112186473.png"
dest_dir = r"C:\Users\ameyg\Desktop\PythonProjects\YourLens\icons"
icon_sizes = [16, 48, 128]

if not os.path.exists(dest_dir):
    os.makedirs(dest_dir)

if has_pil:
    print("PIL found. Resizing icons...")
    try:
        with Image.open(source_path) as img:
            for size in icon_sizes:
                resized = img.resize((size, size), Image.Resampling.LANCZOS)
                resized.save(os.path.join(dest_dir, f"icon{size}.png"))
        print("Icons created successfully.")
    except Exception as e:
        print(f"Error resizing: {e}. Fallback to copy.")
        has_pil = False

if not has_pil:
    print("PIL not found or error. Copying original file...")
    for size in icon_sizes:
        shutil.copy(source_path, os.path.join(dest_dir, f"icon{size}.png"))
    print("Icons copied (not resized).")
