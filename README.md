# KalaNode Creative Studio

KalaNode has two deliberately separate rendering paths:

- AI Render runs a real ComfyUI API workflow for installed Stable Diffusion 1.5 / SDXL checkpoints.
- Image Studio and Video Studio keep the local Canvas / MediaRecorder procedural tools for lightweight offline previews and motion graphics. Those tools are not diffusion-model inference or AI video.

## Requirements for actual AI image generation

- Node.js 22 LTS.
- ComfyUI running on this PC or another trusted device.
- An SD 1.5 or SDXL checkpoint installed in ComfyUI/models/checkpoints.
- A GPU with enough VRAM for the selected model and resolution. CPU mode may work on supported ComfyUI setups but can be very slow. On low-memory hardware, start at 512–768 pixels.

KalaNode does not include or automatically download model weights. Model cards in Model Hub are references; only checkpoints discovered from your ComfyUI installation are selectable as installed models.

## Start ComfyUI on Windows

Use your normal ComfyUI launcher, or from the ComfyUI folder run:

~~~powershell
python main.py --listen 127.0.0.1 --port 8188
~~~

The app server proxies requests to ComfyUI, so browser CORS flags are not required.

For another PC on your private LAN, enter its private address, for example http://192.168.1.50:8188. To use a trusted remote hostname, add that exact host to COMFYUI_ALLOWED_HOSTS in the .env file. Only allow hosts you control.

## Start KalaNode

~~~powershell
npm install
Copy-Item .env.example .env
npm run dev
~~~

Open http://localhost:3000, go to Models, enter the ComfyUI base address, and choose Test Connection. Then open AI Render.

## What AI Render currently supports

Text-to-image uses this standard ComfyUI API graph:

CheckpointLoaderSimple → CLIPTextEncode (positive + negative) → EmptyLatentImage → KSampler → VAEDecode → SaveImage.

Image-to-image uploads the reference image to ComfyUI, loads it with LoadImage, resizes/crops it to the selected aspect ratio and resolution with Lanczos ImageScale, encodes it through VAEEncode, then samples using the selected denoise strength.

The bridge reads installed checkpoints, sampler names and scheduler names from ComfyUI. It submits jobs through /prompt, tracks them through /queue and /history, and downloads the resulting image through /view. Outputs are saved into the KalaNode Gallery / IndexedDB.

This first integrated workflow targets standard SD 1.5 and SDXL checkpoints. FLUX and video models require different model-specific graphs and custom nodes; this version does not pretend that they work through the SD/SDXL template. Real AI video generation is not yet integrated.

## Tests and build

~~~powershell
npm run test
npm run lint
npm run build
~~~

A GitHub Actions workflow runs unit tests, type-checking and the production build on pushes and pull requests.
