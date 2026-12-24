// The files of one answer as HTML: the list (photos, the voice memo) and, where files can be added, the buttons that
// public/uploader.js turns into a recorder and a photo picker. Used by the storyteller's answer page and the organizer's story
// page, so both look and behave alike. The words reach the script as data-t-* attributes (translated here, in the page's
// language). Without JavaScript the list still shows, with a link to each file.
import { t } from './i18n.js'
import { esc } from './html.js'
import { MAX_PHOTOS } from './media.js'

const clock = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
const WORDS = ['record', 'stop', 'use', 'again', 'photos', 'remove', 'listen', 'download', 'uploading', 'recording', 'dictate', 'dictate_stop', 'mic_denied', 'unsupported', 'sent', 'err.type', 'err.size', 'err.seconds', 'err.count', 'err.unavailable', 'err.quota', 'err.generic']

/**
 * `base`: the address the calls go to ('/s/<link>/media', '/app/p/<id>/s/<id>/media'). `items`: the stored files of the
 * answer (rows of `media`). `add`: false (nothing can be added: the list only), or { audio: bool, photos: bool, minutes }.
 * `audience`: 'storyteller' or 'organizer' (a storyteller is never told about plans or limits: a full storage reads as "not
 * right now"). `canRemove`: whether the Remove buttons show.
 */
export function mediaSection({ base, items, add = false, audience = 'storyteller', canRemove = true, lang = 'en', dictate = false }) {
  const rows = items.map((m) => {
    const url = `${base}/${esc(m.id)}`
    const remove = canRemove ? `<button type="button" class="linklike" data-remove>${esc(t('media.remove'))}</button>` : ''
    if (m.kind === 'photo') return `<li class="media-item media-photo" data-id="${esc(m.id)}"><a href="${url}"><img src="${url}" alt="" loading="lazy"></a>${remove}</li>`
    return `<li class="media-item media-audio" data-id="${esc(m.id)}" data-type="${esc(m.content_type)}"><button type="button" class="ui-btn" data-play>${esc(t('media.listen'))}${m.seconds ? ` (${clock(m.seconds)})` : ''}</button><audio controls hidden></audio><a class="ui-btn" href="${url}">${esc(t('media.download'))}</a>${remove}</li>`
  }).join('\n')
  if (!add && !items.length) return ''
  const texts = WORDS.map((w) => {
    const key = w === 'err.quota' && audience === 'storyteller' ? 'media.err.unavailable' : `media.${w}`
    return ` data-t-${w.replace(/[._]/g, '-')}="${esc(t(key, w === 'err.seconds' ? { minutes: add?.minutes || 10 } : {}))}"`
  }).join('')
  const buttons = add ? `<p class="media-actions">
${add.audio ? `<button type="button" class="ui-btn" data-record hidden>${esc(t('media.record'))}</button>` : ''}${dictate ? `<button type="button" class="ui-btn" data-dictate hidden>${esc(t('media.dictate'))}</button>` : ''}${add.photos ? `<label class="ui-btn media-pick" hidden>${esc(t('media.photos'))}<input type="file" accept="image/jpeg,image/png,image/webp" multiple data-photos></label>` : ''}
</p>
<div class="media-recorder" data-recorder hidden></div>` : ''
  return `<section class="media" id="media" aria-labelledby="media-h" data-base="${esc(base)}"${add ? ` data-add data-max-photos="${MAX_PHOTOS}" data-max-seconds="${(add.minutes || 10) * 60}" data-audio="${add.audio ? 1 : 0}"` : ''} data-lang="${esc(lang)}"${texts}>
<h2 id="media-h" class="sr">${esc(t('media.title'))}</h2>
${buttons}
<ul class="media-list">
${rows}
</ul>
<p class="hint media-status" role="status" aria-live="polite"></p>
</section>`
}
