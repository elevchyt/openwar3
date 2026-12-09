/** Runs before the first paint (app/layout.tsx): names the visitor's system on <html>, and nothing
 *  at all where we ship no build for it. Android says "Linux" in its user agent (so it is asked
 *  FIRST), ChromeOS says "CrOS", and an iPad says "Macintosh" but has a touch screen, which no
 *  Mac has. */
export const OS_SCRIPT = `(function(n){var p=((n.userAgentData&&n.userAgentData.platform)||"")+" "+n.userAgent,o=/Android/i.test(p)?"android":/CrOS|iPhone|iPad|iPod/i.test(p)?"":/Windows/i.test(p)?"windows":/Mac ?OS|Macintosh/i.test(p)?(n.maxTouchPoints>1?"":"macos"):/Linux|X11/i.test(p)?"linux":"";if(o)document.documentElement.dataset.os=o})(navigator)`;
