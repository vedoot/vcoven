// Map sticker coordinates onto the 768 × 384 blank cartridge template.
function cartridgeBanner(image, shell, color) {
  const canvas = document.createElement('canvas')
  // Keep the shell near its native resolution for high-density displays.
  // The converter downsamples the composition once to 256 × 128 with Lanczos.
  canvas.width = 768
  canvas.height = 384
  const c = canvas.getContext('2d')
  c.imageSmoothingQuality = 'high'
  c.drawImage(shell,0,0)
  if (color) {
    // Apply luminance to the shell before compositing the original label.
    const pixels = c.getImageData(0,0,canvas.width,canvas.height)
    const data = pixels.data
    const rgb = color.match(/../g).map(pair => parseInt(pair,16))
    const ramp = Array.from({length:256}, (_,v) => rgb.map(channel => {
      const delta = v - 74
      if (delta < 0) return channel * v/74
      return channel + (255-channel) * Math.min(1, delta/160)
    }))
    for (let i=0; i<data.length; i+=4) {
      if (!data[i+3]) continue
      const shade = ramp[(data[i]+2*data[i+1]+data[i+2]) >> 2]
      data[i] = shade[0]
      data[i+1] = shade[1]
      data[i+2] = shade[2]
    }
    c.putImageData(pixels,0,0)
  }
  c.translate(canvas.width/2,canvas.height/2)
  c.scale(372/345,372/345)
  c.translate(-549.5,-710.5)

  // Keep white paper under transparent artwork, independent of shell tint.
  c.beginPath()
  c.roundRect(330,612,442,233,10)
  c.fillStyle = '#fff'
  c.fill()
  if (!image) return canvas
  c.clip()
  // Fill the rounded sticker without stretching the artwork or adding bars.
  const scale = Math.max(442/image.width,233/image.height)
  const w = 442/scale, h = 233/scale
  // GBA title screens usually place the game name near the top.
  c.drawImage(image,(image.width-w)/2,(image.height-h)*0.2,w,h,330,612,442,233)
  return canvas
}

// Shared by the standalone page and Firebase. Search the catalog locally.
const bannerMedia = (() => {
  const el = id => document.getElementById(id)
  const key = s => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
  const repo = 'libretro-thumbnails/Nintendo_-_Game_Boy_Advance'
  const status = el('art-status')
  const games = el('art-games')
  const preview = el('art-preview')
  const types = [
    ['Named_Boxarts', 'Cover'], ['Named_Logos', 'Logo'],
    ['Named_Titles', 'Title screen'], ['Named_Snaps', 'Screenshot']
  ]
  const slots = ['icon', 'banner']
  const versions = {icon: 0, banner: 0}
  const protectedSlots = new Set()
  let catalogPromise
  let artGeneration = 0
  let timer
  const title = el('title')
  const query = el('art-query')
  const picker = el('art-picker')

  async function loadCatalog() {
    const response = await fetch('https://api.github.com/repos/' + repo + '/git/trees/master?recursive=1')
    if (!response.ok) throw Error()
    const data = await response.json()
    if (data.truncated) throw Error()
    const index = new Map()
    for (const {path} of data.tree) {
      const match = /^(Named_(?:Boxarts|Logos|Titles|Snaps))\/([^/]+)\.png$/.exec(path)
      if (!match) continue
      const [,folder,name] = match
      if (!index.has(name)) index.set(name, {name, normalized:key(name), folders:new Set()})
      index.get(name).folders.add(folder)
    }
    return [...index.values()].sort((a,b) => a.name.length - b.name.length || a.name.localeCompare(b.name))
  }

  function matches(index, text) {
    const term = key(text)
    if (!term) return []
    const exact = index.filter(item => item.normalized === term)
    const rest = index.filter(item => item.normalized !== term && item.normalized.includes(term))
    if (exact.length || rest.length) return exact.concat(rest)
    // A ROM dump may include a release number, region or revision tag.
    const simple = key(text.replace(/^\d{3,5}\s*[-_]\s*/, '').replace(/\s*[(\[].*$/, ''))
    return simple && simple !== term ? index.filter(item => item.normalized.includes(simple)) : []
  }

  function artURL(game, folder) {
    return 'https://raw.githubusercontent.com/' + repo + '/master/' + folder + '/' + encodeURIComponent(game.name) + '.png'
  }

  const cartridge = el('banner-cartridge')
  // Approximate solid shell colors from retail GBA releases.
  const finishes = [
    ['Graphite', 'Standard GBA', '505055'],
    ['Black', 'bit Generations', '25262b'],
    ['Gray', 'Classic NES Series', '999998'],
    ['Red', 'Rockman EXE 4 Red Sun', 'df2723'],
    ['Yellow', 'Famicom Mini Disk System', 'f8c311'],
    ['Teal', 'Rockman EXE 5 Team of Colonel', '009e87'],
    ['Blue', 'Rockman EXE 4 Blue Moon', '0877d1'],
    ['Purple', 'Hikaru no Go 3 · Joy Carry', '7245a8']
  ]
  const colors = el('cartridge-colors')
  const caption = el('shell-caption')
  let finish = 0, revision = 0
  function shellColor() {
    return finish ? finishes[finish][2] : ''
  }
  for (const [i,[name,game,front]] of finishes.entries()) {
    const option = document.createElement('input')
    option.type = 'radio'
    option.name = 'shell-color'
    option.checked = i === finish
    option.value = front
    option.title = name + ' · ' + game
    option.setAttribute('aria-label',option.title)
    option.style.backgroundColor = '#' + front
    option.onchange = () => {
      if (!option.checked) return
      finish = i
      caption.textContent = option.title
      renderBanner()
    }
    if (option.checked) caption.textContent = option.title
    el('shell-swatches').append(option)
  }
  const shellURL = new URL('cartridge.png', document.currentScript.src)
  let originalBanner, shell
  function loadShell() {
    if (!shell) {
      shell = new Image()
      shell.src = shellURL.href
    }
    return shell.decode().then(() => shell)
  }
  function renderBanner() {
    const token = ++revision
    colors.hidden = !cartridge.checked
    const tint = shellColor()

    const file = el('banner-input').files[0]
    bannerFile = null
    if (!file || originalBanner?.file !== file) {
      el('preview-banner').textContent = 'No banner uploaded'
      if (cartridge.checked) loadShell().then(casing => {
        if (token !== revision) return
        const preview = new Image()
        preview.alt = 'Empty cartridge'
        preview.src = cartridgeBanner(null,casing,tint).toDataURL()
        el('preview-banner').replaceChildren(preview)
      }).catch(() => {})
      return
    }
    const {url} = originalBanner
    const show = (output, src) => {
      bannerFile = output
      el('banner-thumb').src = src
      const preview = new Image()
      preview.alt = 'Banner'
      preview.src = src
      el('preview-banner').replaceChildren(preview)
      checkReady()
    }
    if (!cartridge.checked) return show(file,url)
    checkReady()
    const image = new Image()
    const current = () => token === revision && cartridge.checked && el('banner-input').files[0] === file
    image.onerror = () => {
      if (!current()) return
      cartridge.checked = false
      colors.hidden = true
      show(file,url)
      status.textContent = 'Could not create cartridge. Try a PNG or JPEG banner.'
    }
    image.onload = async () => {
      if (!current()) return
      try {
        const casing = await loadShell()
        if (!current()) return
        const canvas = cartridgeBanner(image, casing,tint)
        canvas.toBlob(blob => {
          if (!current()) return
          if (!blob) return image.onerror()
          show(new File([blob],'cartridge.png',{type:'image/png'}),canvas.toDataURL())
        },'image/png')
      } catch { image.onerror() }
    }
    image.src = url
  }
  function rotates() {
    return cartridge.checked
  }
  cartridge.onchange = renderBanner
  function setBanner(file,url) {
    originalBanner = {file,url}
    renderBanner()
  }

  function clearSlot(slot) {
    versions[slot]++
    el(slot + '-input').value = ''
    el(slot + '-zone').classList.remove('has-file')
    el(slot + '-file').textContent = ''
    el(slot + '-thumb').removeAttribute('src')
    el(slot + '-remove').hidden = true
    el('preview-' + slot).textContent = slot === 'icon' ? '?' : 'No banner uploaded'
    if (slot === 'icon') iconFile = null
    else { originalBanner = null; bannerFile = null; if (cartridge.checked) renderBanner() }
    checkReady()
  }

  for (const slot of slots) {
    const input = el(slot + '-input')
    input.addEventListener('change', event => {
      if (!input.files[0]) return
      versions[slot]++
      if (slot === 'banner') {
        originalBanner = null
        bannerFile = null
        checkReady()
      }
      if (event.detail !== 'auto') protectedSlots.add(slot)
      el(slot + '-remove').hidden = false
    })
    el(slot + '-remove').onclick = () => {
      protectedSlots.add(slot)
      clearSlot(slot)
      status.textContent = 'Choose another image on Libretro or upload your own.'
    }
  }

  async function applyArt(game, slot, folders, automatic) {
    const version = ++versions[slot]
    for (const folder of folders) {
      if (!game.folders.has(folder)) continue
      try {
        const response = await fetch(artURL(game, folder))
        if (!response.ok) continue
        const blob = await response.blob()
        if (blob.type !== 'image/png') continue
        if (version !== versions[slot]) return
        const file = new File([blob], folder.slice(6) + '.png', {type:'image/png'})
        const transfer = new DataTransfer()
        transfer.items.add(file)
        const input = el(slot + '-input')
        input.files = transfer.files
        input.dispatchEvent(new CustomEvent('change', {detail:automatic ? 'auto' : 'manual'}))
        if (!automatic) status.textContent = 'Selected ' + slot + ' from ' + game.name
        return
      } catch { /* Try the next available artwork type. */ }
    }
    if (!automatic && version === versions[slot]) status.textContent = 'Image unavailable. Try another or upload a PNG.'
  }

  function showArt(game) {
    preview.replaceChildren()
    if (!game) return
    for (const [folder,label] of types) {
      if (!game.folders.has(folder)) continue
      const card = document.createElement('div')
      const image = new Image()
      image.alt = label
      image.src = artURL(game,folder)
      card.append(image)
      for (const slot of slots) {
        const button = document.createElement('button')
        button.type = 'button'
        button.textContent = slot === 'icon' ? 'Set icon' : 'Set banner'
        button.setAttribute('aria-label', 'Use ' + label + ' as ' + slot)
        button.onclick = () => applyArt(game, slot, [folder], false)
        card.append(button)
      }
      preview.append(card)
    }
  }

  async function search(automatic, token) {
    const term = (automatic ? title : query).value.trim()
    if (!key(term)) { status.textContent = 'Enter a title or upload your own images.'; return }
    status.textContent = 'Searching Libretro…'
    try {
      catalogPromise ??= loadCatalog().catch(error => { catalogPromise = null; throw error })
      const index = await catalogPromise
      if (token !== artGeneration) return
      const results = matches(index, term).slice(0,60)
      const first = results[0]
      if (!automatic) {
        games.replaceChildren(...results.map(item => new Option(item.name)))
        games.hidden = !first
        games.onchange = () => showArt(results[games.selectedIndex])
        showArt(first)
      }
      if (!first) { status.textContent = 'No match. Try a shorter game name or upload your own images.'; return }
      if (!automatic) { status.textContent = 'Choose a version, then select an icon or banner.'; return }
      const available = slots.filter(slot => !protectedSlots.has(slot))
      await Promise.all(available.map(slot => applyArt(first, slot, slot === 'icon'
        ? ['Named_Boxarts','Named_Titles','Named_Snaps','Named_Logos']
        : ['Named_Logos','Named_Titles','Named_Snaps','Named_Boxarts'], true)))
      if (token !== artGeneration) return
      status.textContent = 'First match · ' + first.name
      if (slots.some(slot => !el(slot + '-input').files.length)) status.textContent += ' · Select missing artwork below or upload a file.'
    } catch {
      if (token === artGeneration) status.textContent = 'Libretro unavailable. Retry or upload your own images.'
    }
  }

  function autoArt(delay) {
    clearTimeout(timer)
    const token = ++artGeneration
    picker.hidden = true
    el('art-search').setAttribute('aria-expanded','false')
    for (const slot of slots) if (!protectedSlots.has(slot)) clearSlot(slot)
    if (protectedSlots.size === slots.length) { status.textContent = 'Keeping your artwork choices.'; return }
    status.textContent = ''
    timer = setTimeout(() => search(true, token), delay)
  }
  title.addEventListener('input', () => autoArt(650))
  el('rom-input').addEventListener('change', () => {
    const file = el('rom-input').files[0]
    if (!file) return
    const name = file.name.replace(/\.(gba|bin)$/i,'').replace(/_/g,' ').trim()
    if (!title.value.trim() || title.value === title.dataset.fromRom) title.value = name
    title.dataset.fromRom = name
    for (const slot of slots) if (!el(slot + '-input').files.length) protectedSlots.delete(slot)
    updatePreview()
    autoArt(0)
  })
  function browse() {
    clearTimeout(timer)
    preview.replaceChildren()
    games.hidden = true
    search(false, ++artGeneration)
  }
  el('art-search').onclick = () => {
    picker.hidden = !picker.hidden
    el('art-search').setAttribute('aria-expanded', String(!picker.hidden))
    if (picker.hidden) return
    query.value = title.value
    query.focus()
    browse()
  }
  el('art-find').onclick = browse
  query.onkeydown = e => { if (e.key === 'Enter') browse() }

  const clipSeconds = 3
  const sounds = el('sound-input')
  const list = el('sound-list')
  const start = el('sound-start')
  const player = el('sound-preview')
  const message = el('sound-status')
  const screenPreview = el('sound-frame')
  let screens, decoded, clip, generation = 0
  function renderClip() {
    if (player.src) URL.revokeObjectURL(player.src)
    player.removeAttribute('src')
    player.hidden = true
    clip = undefined
    if (!decoded) screens = null
    screenPreview.hidden = !screens?.length
    if (!decoded) return
    if (screens?.length) {
      const pixels = screens[Math.min(screens.length-1, Math.round(Number(start.value)*2))]
      const image = new ImageData(new Uint8ClampedArray(pixels.buffer),240,160)
      screenPreview.getContext('2d').putImageData(image,0,0)
    }
    const rate = decoded.sampleRate
    const first = Math.round(Number(start.value) * rate)
    const count = Math.min(clipSeconds * rate, decoded.length - first)
    const bytes = new DataView(new ArrayBuffer(44 + count * 4))
    function tag(offset, text) {
      for (let i = 0; i < text.length; i++) bytes.setUint8(offset+i, text.charCodeAt(i))
    }
    tag(0,'RIFF'); tag(8,'WAVEfmt '); tag(36,'data')
    for (const [offset, n] of [[4,36+count*4],[16,16],[24,rate],[28,rate*4],[40,count*4]]) bytes.setUint32(offset,n,true)
    for (const [offset,n] of [[20,1],[22,2],[32,4],[34,16]]) bytes.setUint16(offset,n,true)
    const left = decoded.getChannelData(0)
    const right = decoded.numberOfChannels > 1 ? decoded.getChannelData(1) : left
    // Linked gain keeps the stereo image intact. Avoid boosting near-silence.
    let energy = 0
    for (let i=first; i<first+count; i++) energy += left[i]**2 + right[i]**2
    const rms = Math.sqrt(energy / (2*count))
    const gain = rms < 0.002 ? 1 : Math.min(6, 0.24 / rms)
    const fade = Math.round(rate * 0.008)
    for (let i=0; i<count; i++) {
      const envelope = Math.min(1, i/fade, (count-1-i)/fade)
      const l = left[first+i]*gain, r = right[first+i]*gain
      const peak = Math.max(Math.abs(l),Math.abs(r))
      const limit = peak > 0.75 ? (0.75 + 0.22*Math.tanh((peak-0.75)/0.22))/peak : 1
      const scale = 32767 * envelope * limit
      bytes.setInt16(44+i*4,Math.round(l*scale),true)
      bytes.setInt16(46+i*4,Math.round(r*scale),true)
    }
    clip = new File([bytes.buffer],'clip.wav',{type:'audio/wav'})
    player.src = URL.createObjectURL(clip)
    player.hidden = false
    message.textContent = 'Clip from ' + Number(start.value).toFixed(2) + ' s · ' + (count/rate).toFixed(2) + ' s'
  }
  async function selectSound() {
    stopCapture()
    list.querySelector('option[value="intro"]')?.remove()
    const token = ++generation
    decoded = undefined
    start.value = 0
    start.hidden = true
    renderClip()
    if (!list.value) { message.textContent = 'No sound selected.'; return }
    const file = sounds.files[Number(list.value)]
    message.textContent = 'Preparing audio…'
    try {
      if (file.size > 20*1024*1024) throw Error()
      const context = new OfflineAudioContext(2,1,32000)
      const audio = await context.decodeAudioData(await file.arrayBuffer())
      if (token !== generation) return
      decoded = audio
      start.max = Math.max(0,audio.duration - clipSeconds)
      start.hidden = audio.duration <= clipSeconds
      renderClip()
    } catch {
      if (token === generation) message.textContent = 'Choose a supported audio file under 20 MiB or select Silence.'
    }
  }
  function matchSound() {
    const title = key(el('title').value)
    const matches = [...sounds.files].map((f,i) => ({i,name:key(f.name.replace(/\.[^.]+$/,''))}))
      .filter(f => title && f.name === title)
    list.value = matches.length === 1 ? String(matches[0].i) : ''
    selectSound()
    if (!list.value) message.textContent = 'No unique title match. Choose a track manually.'
  }
  sounds.onchange = () => {
    el('sound-match').hidden = sounds.files.length < 2
    list.replaceChildren(new Option('Silence',''), ...[...sounds.files].map((f,i) => new Option(f.name,String(i))))
    el('sound-controls').hidden = !sounds.files.length
    if (sounds.files.length === 1) { list.value = '0'; selectSound() }
    else matchSound()
  }
  el('sound-match').onclick = matchSound
  list.onchange = selectSound
  start.oninput = renderClip
  const intro = el('sound-intro')
  const romInput = el('rom-input')
  const workerURL = new URL('intro-worker.js', document.currentScript.src)
  let captureWorker, deadline
  function stopCapture() {
    clearTimeout(deadline)
    captureWorker?.terminate()
    captureWorker = null
    intro.disabled = !romInput.files[0]
    intro.textContent = 'Capture title music'
  }
  function resetSource() {
    stopCapture()
    generation++
    list.querySelector('option[value="intro"]')?.remove()
    list.value = ''
    decoded = undefined
    start.hidden = true
    renderClip()
  }
  romInput.addEventListener('change', () => {
    if (captureWorker || list.value === 'intro') {
      resetSource()
      message.textContent = ''
      el('sound-controls').hidden = !sounds.files.length
    } else intro.disabled = !romInput.files[0]
  })
  intro.onclick = () => {
    if (captureWorker) {
      resetSource()
      message.textContent = 'Capture cancelled. Silence selected.'
      return
    }
    const file = romInput.files[0]
    if (!file) return
    resetSource()
    el('sound-controls').hidden = false
    list.add(new Option('Title music', 'intro'))
    list.value = 'intro'
    intro.textContent = 'Cancel capture'
    message.textContent = 'Capturing game audio… Check the title screen before building.'
    function fail(reason) {
      resetSource()
      message.textContent = reason
    }
    try {
      captureWorker = new Worker(workerURL)
      deadline = setTimeout(() => fail('Capture timed out. Try a custom clip or silence.'), 30000)
      captureWorker.onerror = () => fail('Capture unavailable. Check the mGBA installation.')
      captureWorker.onmessage = ({data}) => {
        if (data.error) { fail(data.error); return }
        stopCapture()
        const {samples, right, rate} = data
        screens = data.screens
        decoded = new AudioBuffer({length:samples.length, sampleRate:rate, numberOfChannels:2})
        decoded.copyToChannel(samples,0)
        decoded.copyToChannel(right,1)
        start.max = Math.max(0,decoded.duration - clipSeconds)
        start.value = Math.min(Number(start.max),data.start)
        start.hidden = decoded.duration <= clipSeconds
        renderClip()
      }
      captureWorker.postMessage({file, clipSeconds})
    } catch { fail('This browser cannot start intro capture.') }
  }
  const local = !!document.querySelector('meta[name="vcoven-local"]')
  if (local) {
    el('qr-btn').hidden = true
    el('feedback-btn').hidden = true
    el('maintenance-banner').textContent = 'Local mode · CIA files are built on this computer. QR installation is unavailable.'
    el('build-btn').textContent = 'Build locally & download'
  }
  async function buildLocal() {
    const button = el('build-btn')
    const status = el('build-status')
    button.disabled = true
    status.className = 'build-status'
    status.textContent = 'Building on this computer…'
    try {
      const form = new FormData()
      if (rotates()) {
        form.append('rotate-cartridge','true')
        if (shellColor()) form.append('cartridge-back',shellColor())
      }
      for (const key of ['rom','icon','banner']) {
        const file = key === 'banner' ? bannerFile : el(key + '-input').files[0]
        if (!file) throw Error('Select a ROM, icon and banner.')
        form.append(key, file)
      }
      for (const key of ['title','long-title','title-id','publisher','product-code','save-type']) {
        form.append(key, el(key).value.trim())
      }
      const sound = bannerMedia.getClip()
      if (sound) form.append('sound', sound)
      const response = await fetch('/local-build', {method:'POST',headers:{'X-VCoven':'local'},body:form})
      if (!response.ok) {
        const data = await response.json().catch(() => ({}))
        throw Error(data.error || 'Local build failed (' + response.status + ').')
      }
      const link = document.createElement('a')
      link.href = URL.createObjectURL(await response.blob())
      link.download = form.get('title') + '.cia'
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 60000)
      status.textContent = 'Built locally. Download started.'
      status.className = 'build-status success'
    } catch (error) {
      status.textContent = error.message
      status.className = 'build-status error'
    } finally { button.disabled = false }
  }
  return {local, buildLocal, setBanner, rotates, shellColor, getClip() {
    if (list.value && !clip) throw Error(message.textContent)
    return clip
  }}
})()
