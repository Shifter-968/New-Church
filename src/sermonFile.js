const types = {
  mp3: 'audio/mpeg', m4a: 'audio/mp4', ogg: 'audio/ogg',
  mp4: 'video/mp4', webm: 'video/webm',
}

export function sermonFileContentType(file) {
  if (!file || file.size === 0 || file.size > 100 * 1024 * 1024 || file.name.length > 200) return null
  const extension = file.name.split('.').pop().toLowerCase()
  return extension === 'webm' && file.type === 'audio/webm' ? 'audio/webm' : types[extension] || null
}
