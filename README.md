# KalaNode Studio for Windows

KalaNode Studio is a Windows desktop app. Install the one setup EXE and open KalaNode from the desktop shortcut. Its local API server runs invisibly inside the desktop process; no terminal window, browser tab or manual localhost configuration is required.

## First launch

On first launch the app automatically prepares its AI engine in the background:

1. Downloads the official ComfyUI Windows portable runtime (pinned release v0.49.0).
2. Extracts its embedded Python runtime.
3. Downloads the Comfy-Org Stable Diffusion 1.5 FP16 checkpoint.
4. Verifies both large downloads using SHA-256.
5. Starts ComfyUI privately on 127.0.0.1 and connects the AI Render screen.

The setup download is about 4 GB in total. An internet connection is needed once for setup; the runtime and model are stored locally afterwards. The setup needs about 9 GB free on the selected drive. If the default drive is short on space, choose another folder directly in the app. The SD 1.5 checkpoint is distributed under the CreativeML OpenRAIL-M license; follow its use restrictions.

The ComfyUI portable package and model are fetched from their official distribution locations and verified against the pinned SHA-256 hashes before use. The installer itself does not bundle several gigabytes of model weights.

## Hardware behaviour

KalaNode checks for NVIDIA support. On a supported NVIDIA PC it starts the NVIDIA portable runtime. On systems without NVIDIA, it starts ComfyUI in CPU mode automatically.

CPU-only image generation is much slower than GPU generation. On a PC with 8 GB RAM and integrated graphics, begin with 512px images and 20 sampling steps. Large images or heavy models may run out of memory or take a long time. This setup does not turn an integrated GPU into a dedicated AI accelerator.

## App controls

- AI Render: real ComfyUI Stable Diffusion 1.5 text-to-image and image-to-image.
- Gallery: generated output is saved to the local IndexedDB gallery.
- Models: desktop app manages the local ComfyUI runtime automatically.
- Retry setup and choose another AI storage folder from AI Render or Model Hub if first-run installation is interrupted.

No manual Python, pip, ComfyUI, CMD, PowerShell, CORS flags or browser localhost setup is required.

## Developer build

~~~powershell
npm install
npm run test
npm run lint
npm run dist:win
~~~

The Windows installer is written to `release-installer/`. GitHub Actions uploads it as the `KalaNode-Windows-Installer` artifact after a push to `main`.
