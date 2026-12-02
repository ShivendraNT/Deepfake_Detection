/**
 * Satya's voice: the same meaning, not the same sentence every time.
 *
 * `copy.ts` holds one canonical line per key (tests and translations rely on it). For the short
 * quips Satya says out loud, this table adds alternative phrasings per language, and `pickLine`
 * chooses one without repeating the previous choice for that key. Greetings follow the time of
 * day. Safety copy (alerts, bands, consent) is never varied: only quips.
 */

import { t, type Lang } from './copy'

type Variants = Partial<Record<Lang, string[]>>

const VARIANTS: Record<string, Variants> = {
  'quip.watching': {
    en: ['On watch!', 'I’ve got your back.', 'Eyes open. Carry on.', 'Watching quietly.'],
    hinglish: ['Nazar rakh raha hoon!', 'Main yahin hoon, aap kaam karo.', 'Chaukas hoon!'],
    hi: ['नज़र रख रहा हूँ!', 'मैं यहीं हूँ, आप काम कीजिए।', 'चौकस हूँ!'],
  },
  'quip.sleep': {
    en: ['Zzz… wake me anytime.', 'Taking a nap. Nothing is being watched.', 'Off duty. Tap me when you need me.'],
    hinglish: ['Zzz… jab chaaho jaga lena.', 'Thoda so leta hoon. Kuch nahi dekh raha.'],
    hi: ['Zzz… जब चाहें जगा लें।', 'थोड़ा सो लेता हूँ। अभी कुछ नहीं देख रहा।'],
  },
  'quip.listening': {
    en: ['I’m listening.', 'Listening to the other side of the call.', 'All ears.'],
    hinglish: ['Sun raha hoon.', 'Dhyaan se sun raha hoon.'],
    hi: ['सुन रहा हूँ।', 'ध्यान से सुन रहा हूँ।'],
  },
  'quip.safe': {
    en: ['Phew, all good!', 'Looks fine to me.', 'Nothing worrying there.'],
    hinglish: ['Phew, sab theek!', 'Sab sahi lag raha hai.'],
    hi: ['चलो, सब ठीक!', 'सब ठीक लग रहा है।'],
  },
  'quip.gulp': {
    en: ['Let me look…', 'Checking it now…', 'One moment, reading it…'],
    hinglish: ['Dekhta hoon…', 'Ek second, check kar raha hoon…'],
    hi: ['देखता हूँ…', 'एक पल, जाँच रहा हूँ…'],
  },
  'quip.pet': {
    en: ['Hehe, that tickles!', 'Again! Again!', 'I like you too.', 'Okay okay, I’m awake!'],
    hinglish: ['Hehe, gudgudi hoti hai!', 'Phir se karo!', 'Achha laga!'],
    hi: ['हीही, गुदगुदी होती है!', 'फिर से!', 'अच्छा लगा!'],
  },
  'quip.drop': {
    en: ['Drop it on me!', 'Give it here, I’ll check it.', 'Let go, I’ve got it.'],
    hinglish: ['Mujh par daal do!', 'Idhar do, check karta hoon.'],
    hi: ['मुझ पर छोड़ दीजिए!', 'इधर दीजिए, जाँच लेता हूँ।'],
  },
}

const GREETINGS: Record<Lang, [string, string, string]> = {
  en: ['Good morning! I’m Satya.', 'Good afternoon! I’m Satya.', 'Good evening! I’m Satya.'],
  hinglish: ['Good morning! Main Satya.', 'Namaste! Main Satya.', 'Good evening! Main Satya.'],
  hi: ['सुप्रभात! मैं सत्य हूँ।', 'नमस्ते! मैं सत्य हूँ।', 'शुभ संध्या! मैं सत्य हूँ।'],
}

const lastPick = new Map<string, number>()

function fill(template: string, vars?: Record<string, string>): string {
  if (!vars) return template
  return template.replace(/\{(\w+)\}/g, (_, name: string) => vars[name] ?? `{${name}}`)
}

/** One line for `key`: varied for quips, the canonical copy for everything else. */
export function pickLine(
  key: string,
  lang: Lang,
  vars?: Record<string, string>,
  now: Date = new Date(),
  random: () => number = Math.random,
): string {
  if (key === 'quip.hello') {
    const hour = now.getHours()
    return GREETINGS[lang][hour < 12 ? 0 : hour < 17 ? 1 : 2]
  }
  const options = VARIANTS[key]?.[lang]
  if (!options || options.length === 0) return t(key, lang, vars)
  const previous = lastPick.get(`${key}:${lang}`)
  let index = Math.floor(random() * options.length) % options.length
  if (options.length > 1 && index === previous) index = (index + 1) % options.length
  lastPick.set(`${key}:${lang}`, index)
  return fill(options[index], vars)
}
