// One fresh mGBA instance per capture. No BIOS, save files or playback.
const seconds = 24
const skip = 6
const rate = 32000

function suggestStart(samples, right) {
  // Ignore isolated clicks. Require 150 ms of sustained audio.
  let active = 0
  const windowSize = Math.round(rate / 20)
  for (let i = 0; i + windowSize <= samples.length; i += windowSize) {
    let energy = 0
    for (let j = i; j < i + windowSize; j++) energy += (samples[j] ** 2 + right[j] ** 2) / 2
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
  const right = new Float32Array(output.length)
  // Fractional-delay low-pass filter. Keep the delay line across video frames.
  const history = new Float32Array(64)
  let size = 0, phase = 0, cursor = 0, sourceRate, filters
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
    if (hz !== sourceRate) {
      sourceRate = hz
      const cutoff = 0.92 * Math.min(1, rate / hz)
      filters = Array.from({length:129}, (_,k) => {
        const weights = Float32Array.from({length:32}, (_,j) => {
          const x = j - 15 - k/128
          const angle = Math.PI * x
          const sinc = x === 0 ? cutoff : Math.sin(cutoff * angle) / angle
          return sinc * (0.5 + 0.5 * Math.cos(angle / 16))
        })
        const sum = weights.reduce((a,b) => a+b,0)
        return weights.map(w => w / sum)
      })
    }
    const frames = core._mgbawasm_read_audio(buffer, 4096)
    for (let i = 0; i < frames && size < output.length; i++) {
      const index = buffer / 2 + 2 * i
      cursor = (cursor + 2) & 63
      history[cursor] = core.HEAP16[index] / 32768
      history[cursor+1] = core.HEAP16[index+1] / 32768
      phase += rate / hz
      while (phase >= 1 && size < output.length) {
        phase--
        const weights = filters[Math.round(128 * phase * hz / rate)]
        let l = 0, r = 0
        for (let j = 0; j < 32; j++) {
          const pos = (cursor - 2*j) & 63
          l += history[pos] * weights[j]
          r += history[pos+1] * weights[j]
        }
        output[size] = l
        right[size++] = r
      }
    }
  }
  return {samples:output.subarray(0, size), right:right.subarray(0,size), screens}
}

self.onmessage = async ({data:{file, clipSeconds}}) => {
  try {
    if (file.size < 192 || file.size > 32 * 1024 * 1024) throw Error('Choose a GBA ROM up to 32 MiB.')
    const rom = new Uint8Array(await file.arrayBuffer())
    if (rom[0xB2] !== 0x96) throw Error('Select an unpacked GBA ROM.')
    importScripts('mgba/mgba.js')
    const core = await createMgbaModule({locateFile:name => new URL('mgba/' + name, self.location.href).href})
    const {samples, right, screens} = capture(core, rom)
    // Estimate the title moment, then check for sustained music around it.
    const target = Math.min(skip + 10, Math.max(0, samples.length / rate - clipSeconds))
    const index = Math.round(target * rate)
    const offset = suggestStart(samples.subarray(index), right.subarray(index))
    const start = offset < 0 ? suggestStart(samples, right) : target + offset
    if (start < 0) throw Error('No sustained audio in the first 24 seconds. Try a custom clip or silence.')
    self.postMessage({samples, right, rate, start, screens}, [samples.buffer, right.buffer, ...screens.map(s => s.buffer)])
  } catch (error) {
    self.postMessage({error: error.message})
  }
}
