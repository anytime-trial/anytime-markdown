export type ParsedImageDataUrl = { mime: string; extension: string; base64: string };

export function parseImageDataUrl(url: string): ParsedImageDataUrl | null {
  const match = /^data:image\/([a-zA-Z0-9]+(?:\+[a-zA-Z0-9]+)?);base64,([A-Za-z0-9+/]+={0,2})$/.exec(url);
  if (!match) return null;

  const subtype = match[1];
  const extension = subtype === 'jpeg' ? 'jpg' : subtype.split('+')[0];
  return { mime: `image/${subtype}`, extension, base64: match[2] };
}
