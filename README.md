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

## Integrated Kaggle Wan 2.2 Cloud rendering

The Windows desktop app includes a **Kaggle Cloud** page. It submits a private Kaggle GPU kernel, waits for the run to finish, downloads the MP4, and adds the video directly to the local Gallery. No separate notebook, Kaggle CLI installation, public tunnel, or manual video import is needed.

### One-time Kaggle authorization

1. Open **Kaggle Cloud** in KalaNode.
2. Open the official [Kaggle API settings](https://www.kaggle.com/settings/api) and create/download your API credentials JSON.
3. Choose **Import kaggle.json** once in KalaNode. The Windows app encrypts the username and API key using Windows secure storage. The key is not included in the Kaggle kernel code. Temporary local authentication files are deleted after each API operation.

Kaggle account authorization is required; KalaNode cannot create or authorize a Kaggle account on your behalf. GPU availability and weekly accelerator quota remain controlled by Kaggle.

### Wan 2.2 workflow

- Uses the official Comfy-Org Wan 2.2 TI2V-5B diffusion model, Wan VAE and UMT5 text encoder.
- Supports Text-to-Video and Image-to-Video from a local KalaNode Gallery image.
- Runs a private Kaggle kernel with the NVIDIA T4 accelerator request and internet access enabled.
- Uses 832×480, 24 FPS and 2–4 second clips by default.
- Downloads the completed MP4 into KalaNode and stores it in Gallery automatically.

The first run downloads roughly 17 GB of model weights from Hugging Face inside the temporary Kaggle session. Kaggle sessions are not persistent, so a later session may need to download those files again. Kaggle may queue or deny GPU sessions when quota or capacity is unavailable. This is an on-demand batch workflow, not a permanent API server; the app does not create a public ComfyUI endpoint or tunnel.

## Remote Wan 2.1 video generation

Video Studio can submit real Wan 2.1 Text-to-Video and Image-to-Video workflows to a separately hosted ComfyUI server with a GPU. KalaNode does not provide or pay for that GPU server; a reachable Remote GPU endpoint is required.

1. In Model Hub, enter the final HTTPS ComfyUI API base URL. If the gateway requires a Bearer token, save it in the token field. In the Windows app the token is encrypted using the OS secure-storage API; it is not written into the IndexedDB settings.
2. Select **Test Wan 2.1 Server**. The app checks ComfyUI model lists and the required video nodes before enabling the relevant mode.
3. On the remote server, place the official Comfy-Org Wan 2.1 model files in these folders:
   - `models/diffusion_models/wan2.1_t2v_1.3B_fp16.safetensors` for text-to-video.
   - `models/diffusion_models/wan2.1_i2v_480p_14B_fp16.safetensors` for image-to-video.
   - `models/text_encoders/umt5_xxl_fp8_e4m3fn_scaled.safetensors`.
   - `models/vae/wan_2.1_vae.safetensors`.
   - `models/clip_vision/clip_vision_h.safetensors` for image-to-video.
4. Restart or refresh the remote ComfyUI model lists, test the connection again, then create the video in KalaNode Video Studio. Generated MP4 output is returned to the local Gallery.

Wan 2.1 uses native 16 FPS output in this integration. The 1.3B T2V workflow and 14B I2V workflow have different memory requirements; use a GPU host sized for the selected checkpoint. The 14B FP16 image-to-video model is particularly large. A generic ComfyUI server without the listed weights and Wan nodes cannot generate Wan video.

Do not expose an unauthenticated ComfyUI port directly to the public Internet. Use HTTPS and a trusted authentication gateway. The Bearer token field is for a gateway that accepts the standard `Authorization: Bearer` header.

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
