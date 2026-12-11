const { URL } = require('url');

function parseXmlAttrs(attrString) {
  const attrs = {};
  const re = /([a-zA-Z0-9_:-]+)\s*=\s*"([^"]*)"/g;
  let m;
  while ((m = re.exec(attrString)) !== null) {
    attrs[m[1]] = m[2];
  }
  return attrs;
}

function parseIsoDuration(iso) {
  if (!iso) return 0;
  const m = String(iso).match(/PT(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?/i);
  if (!m) return 0;
  return (Number(m[1] || 0) * 3600) + (Number(m[2] || 0) * 60) + Number(m[3] || 0);
}

function resolveDashUrl(uri, baseUrl) {
  try {
    return new URL(uri, baseUrl).toString();
  } catch {
    return uri;
  }
}

function applyTemplate(template, { repId, number, bandwidth, time }) {
  return String(template)
    .replace(/\$RepresentationID\$/g, repId || '')
    .replace(/\$Bandwidth\$/g, String(bandwidth || 0))
    .replace(/\$Time(?:%0(\d+)d)?\$/g, (_, pad) => {
      const s = String(time ?? 0);
      return pad ? s.padStart(Number(pad), '0') : s;
    })
    .replace(/\$Number(?:%0(\d+)d)?\$/g, (_, pad) => {
      const s = String(number ?? 1);
      return pad ? s.padStart(Number(pad), '0') : s;
    });
}

function extractFirstTagText(xml, tagName) {
  const re = new RegExp(`<${tagName}[^>]*>([\\s\\S]*?)<\\/${tagName}>`, 'i');
  const m = xml.match(re);
  return m ? m[1].trim() : null;
}

function parseSegmentTemplate(blockXml, baseUrl, repAttrs, durationSec) {
  const stMatch = blockXml.match(/<SegmentTemplate([^>]*?)(?:\/>|>([\s\S]*?)<\/SegmentTemplate>)/i);
  if (!stMatch) return null;

  const stAttrs = parseXmlAttrs(stMatch[1] || '');
  const stInner = stMatch[2] || '';
  const timescale = Number(stAttrs.timescale || 1);
  const startNumber = Number(stAttrs.startNumber || 1);
  const segDuration = Number(stAttrs.duration || 0);

  const initialization = stAttrs.initialization
    ? resolveDashUrl(
        applyTemplate(stAttrs.initialization, {
          repId: repAttrs.id,
          bandwidth: repAttrs.bandwidth,
        }),
        baseUrl
      )
    : null;

  const segments = [];
  if (stAttrs.media) {
    const timelineMatch = stInner.match(/<SegmentTimeline>([\s\S]*?)<\/SegmentTimeline>/i);
    if (timelineMatch) {
      const sTags = [...timelineMatch[1].matchAll(/<S([^>]*?)\/>/gi)];
      let currentTime = 0;
      let segNum = startNumber;
      for (const sTag of sTags) {
        const sAttrs = parseXmlAttrs(sTag[1]);
        if (sAttrs.t !== undefined) currentTime = Number(sAttrs.t);
        const d = Number(sAttrs.d || 0);
        const r = Number(sAttrs.r || 0);
        for (let k = 0; k <= r; k++) {
          const url = resolveDashUrl(
            applyTemplate(stAttrs.media, {
              repId: repAttrs.id,
              number: segNum,
              bandwidth: repAttrs.bandwidth,
              time: currentTime,
            }),
            baseUrl
          );
          segments.push({ index: segments.length, number: segNum, time: currentTime, url });
          currentTime += d;
          segNum += 1;
        }
      }
    } else if (segDuration > 0 && durationSec > 0) {
      const segSec = segDuration / timescale;
      const count = Math.max(1, Math.ceil(durationSec / segSec));
      for (let idx = 0; idx < count; idx++) {
        const num = startNumber + idx;
        const url = resolveDashUrl(
          applyTemplate(stAttrs.media, {
            repId: repAttrs.id,
            number: num,
            bandwidth: repAttrs.bandwidth,
            time: idx * segDuration,
          }),
          baseUrl
        );
        segments.push({ index: idx, number: num, time: idx * segDuration, url });
      }
    }
  }

  return { initialization, segments };
}

/**
 * Parses an MPEG-DASH (.mpd) manifest into selectable video qualities paired with audio.
 */
function parseDash(xmlText, manifestUrl) {
  const xml = String(xmlText || '');
  const mpdMatch = xml.match(/<MPD([^>]*)>/i);
  const mpdAttrs = mpdMatch ? parseXmlAttrs(mpdMatch[1]) : {};
  const totalDuration = parseIsoDuration(mpdAttrs.mediaPresentationDuration);

  const mpdBase = extractFirstTagText(xml, 'BaseURL');
  const rootBase = mpdBase ? resolveDashUrl(mpdBase, manifestUrl) : manifestUrl;

  const videoStreams = [];
  const audioStreams = [];

  const adaptationSets = [...xml.matchAll(/<AdaptationSet([^>]*)>([\s\S]*?)<\/AdaptationSet>/gi)];
  for (const asMatch of adaptationSets) {
    const asAttrs = parseXmlAttrs(asMatch[1]);
    const asBody = asMatch[2];
    const asBaseText = extractFirstTagText(asBody.split(/<Representation/i)[0], 'BaseURL');
    const asBaseUrl = asBaseText ? resolveDashUrl(asBaseText, rootBase) : rootBase;

    const asSegmentTemplateBlock = asBody.split(/<Representation/i)[0];
    const reps = [...asBody.matchAll(/<Representation([^>]*?)(?:\/>|>([\s\S]*?)<\/Representation>)/gi)];

    for (const repMatch of reps) {
      const repAttrs = { ...asAttrs, ...parseXmlAttrs(repMatch[1]) };
      const repBody = repMatch[2] || '';
      const mimeType = (repAttrs.mimeType || '').toLowerCase();
      const contentType = (repAttrs.contentType || '').toLowerCase();

      const isVideo =
        contentType === 'video' ||
        mimeType.startsWith('video/') ||
        Boolean(repAttrs.width || repAttrs.height);
      const isAudio = contentType === 'audio' || mimeType.startsWith('audio/');

      const repBaseText = extractFirstTagText(repBody, 'BaseURL');
      const repUrl = repBaseText ? resolveDashUrl(repBaseText, asBaseUrl) : null;

      let segInfo = parseSegmentTemplate(repBody, asBaseUrl, repAttrs, totalDuration);
      if (!segInfo) {
        segInfo = parseSegmentTemplate(asSegmentTemplateBlock, asBaseUrl, repAttrs, totalDuration);
      }

      const bandwidth = Number(repAttrs.bandwidth || 0);
      const width = Number(repAttrs.width || 0);
      const height = Number(repAttrs.height || 0);

      const entry = {
        id: repAttrs.id || '',
        mimeType,
        codecs: repAttrs.codecs || '',
        bandwidth,
        width,
        height,
        label: height ? `${height}p${height >= 720 ? ' HD' : ''}` : `${Math.round(bandwidth / 1000)} kbps`,
        baseUrl: repUrl,
        initialization: segInfo ? segInfo.initialization : null,
        segments: segInfo ? segInfo.segments : [],
      };

      if (isVideo) videoStreams.push(entry);
      else if (isAudio) audioStreams.push(entry);
    }
  }

  videoStreams.sort((a, b) => (b.height - a.height) || (b.bandwidth - a.bandwidth));
  audioStreams.sort((a, b) => b.bandwidth - a.bandwidth);

  const bestAudio = audioStreams[0] || null;
  const qualities = videoStreams.map((v) => ({
    ...v,
    audio: bestAudio,
  }));

  return {
    duration: totalDuration,
    qualities,
    videoStreams,
    audioStreams,
  };
}

module.exports = {
  parseDash,
  parseIsoDuration,
};
