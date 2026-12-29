# Geiru protection for Timeline Extend

Open [Geiru v001](../workflows/h3_obvpm_timeline_geiru_v001.json) after restarting ComfyUI and reloading the browser. It uses the same dependencies as 007A, plus [Geiru Context Suite](https://github.com/roycho87/geiru_context_suite) for protected runs. The integration uses internal adapter functions tested with version 1.1.56.

1. Generate a clip and add it to the Timeline, or use an existing take with a matching .mctx.safetensors file.
2. Select Extend. Expand Geiru below the next-run row and choose Geiru Default. Original is the initial preset and disables protection.
3. Leave Keystone on Auto for the first compatible take up to and including the pinned clip. To change scenes, select a specific take from the dropdown. The selection follows the clip path across timeline moves. It uses the first single-frame latent after any hidden head context, independent of timeline cuts.
4. Run and review the result before adding it. For a comparison, repeat with Original using the same source, cut, prompt and seed.

Custom exposes Keystone Attention (10 by default, 1 disables it), Context Noise (0 to 1), linear/ease/ethanfel fades, head chunks (0 for auto) and optional attention blocks (blank uses lighting blocks). Settings travel with the workflow. Removing a manually chosen reference requires selecting another clip or Auto.

Only masked Extend from a native take uses protection. Generation, pixel fallback, Prepend, Bridge, Loop and joint upscale keep their existing behavior. An enabled protected extension requires the adapter and a matching reference resolution.

## Wiring

The Timeline sends a temporary reference with the pin. Apply Pins separates it from the serialized recipe. H3 Timeline Geiru Protection takes the applied latent, resolved pins and generation model, and sends both outputs to the sampler group. H3 Timeline Geiru Restore takes the same pins and the group's denoised output before **both** decode and save. This step restores held video samples even when the sampler returns its x0 callback result. Keep both nodes in the generation group.

## Local checks

Run Python unittest discovery from the pack directory with the ComfyUI Python environment. The installed-suite test uses small CPU tensors and a test model. The panel test uses Node.js and jsdom. The existing wheel test needs linkedom.
