/** A bigger version of a YouTube Music / YouTube thumbnail URL (lists hand out tiny 60–120px ones; big covers need more). */
export function hiRes(u: string | null | undefined, px = 720): string {
  if (!u) return ''
  return u
    .replace(/=w\d+-h\d+([^/]*)$/, `=w${px}-h${px}$1`)          // lh3.googleusercontent.com/…=w60-h60-l90-rj
    .replace(/=s\d+([^/]*)$/, `=s${px}$1`)                      // yt3.ggpht.com/…=s88-c-k…
    .replace(/(\/vi(?:_webp)?\/[^/]+\/)(default|mqdefault)(\.\w+)$/, '$1hqdefault$3')   // i.ytimg.com video stills
}
