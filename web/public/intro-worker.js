// One fresh mGBA instance per capture. No BIOS, save files or playback.
const seconds = 24
const skip = 6
const rate = 22050

function suggestStart(samples) {
  // Ignore isolated clicks. Require 150 ms of sustained audio.
  let active = 0
  const windowSize = Math.round(rate / 20)
  for (let i = 0; i + windowSize <= samples.length; i += windowSize) {
    let energy = 0
    for (let j = i; j < i + windowSize; j++) energy += samples[j] ** 2
    active = energy / windowSize > 0.003 ** 2 ? active + 1 : 0
    if (active === 3) return Math.max(0, (i - 3 * windowSize) / rate)
  }
  return -1
}

function capture(core, rom) {
  core._mgbawasm_init()
  const pointer = core._malloc(rom.length)
  if (!pointer) throw Error('Insufficient memory for this ROM.')
  core.HEAPU8.set(rom, pointer)
  const loaded = core._mgbawasm_load(pointer, rom.length, 0, 0, 0, 0, 1)
  core._free(pointer)
  if (!loaded) throw Error('mGBA could not open this ROM.')

  const buffer = core._malloc(4096 * 4)
  if (!buffer) throw Error('Insufficient memory for audio.')
  const output = new Float32Array(rate * seconds)
  const screens = []
  let size = 0, phase = 0, total = 0, count = 0
  for (let frame = 0; frame < 60 * seconds && size < output.length; frame++) {
    // One START pulse skips the Pokémon opening. Repeating it can enter the menu.
    core._mgbawasm_set_keys(frame === skip * 60 ? 8 : 0)
    core._mgbawasm_run_frame()
    if (size >= screens.length * rate / 2 && screens.length < seconds * 2) {
      const video = core._mgbawasm_video_ptr()
      const pixels = core.HEAPU8.slice(video, video + 240 * 160 * 4)
      for (let i = 3; i < pixels.length; i += 4) pixels[i] = 255
      screens.push(pixels)
    }
    // Some games change the hardware sample rate immediately after boot.
    const hz = core._mgbawasm_sample_rate()
    if (!(hz > 0)) throw Error('Invalid audio rate.')
    const frames = core._mgbawasm_read_audio(buffer, 4096)
    for (let i = 0; i < frames && size < output.length; i++) {
      const index = buffer / 2 + 2 * i
      total += (core.HEAP16[index] + core.HEAP16[index+1]) / 65536
      count++
      phase += rate / hz
      if (phase >= 1) {
        while (phase >= 1 && size < output.length) {
          output[size++] = total / count
          phase--
        }
        total = 0
        count = 0
      }
    }
  }
  return {samples:output.subarray(0, size), screens}
}

self.onmessage = async ({data:{file, clipSeconds}}) => {
  try {
    if (file.size < 192 || file.size > 32 * 1024 * 1024) throw Error('Choose a GBA ROM up to 32 MiB.')
    const rom = new Uint8Array(await file.arrayBuffer())
    if (rom[0xB2] !== 0x96) throw Error('Select an unpacked GBA ROM.')
    importScripts('mgba/mgba.js')
    const core = await createMgbaModule({locateFile:name => new URL('mgba/' + name, self.location.href).href})
    const {samples, screens} = capture(core, rom)
    // Estimate the title moment, then check for sustained music around it.
    const target = Math.min(skip + 10, Math.max(0, samples.length / rate - clipSeconds))
    const offset = suggestStart(samples.subarray(Math.round(target * rate)))
    const start = offset < 0 ? suggestStart(samples) : target + offset
    if (start < 0) throw Error('No sustained audio in the first 24 seconds. Try a custom clip or silence.')
    self.postMessage({samples, rate, start, screens}, [samples.buffer, ...screens.map(s => s.buffer)])
  } catch (error) {
    self.postMessage({error: error.message})
  }
}
