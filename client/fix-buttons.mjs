import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve('src/app');

const FLAG_MAP = {
  'p-button-outlined': '[outlined]="true"',
  'p-button-text': '[text]="true"',
  'p-button-rounded': '[rounded]="true"',
  'p-button-raised': '[raised]="true"',
  'p-button-sm': 'size="small"',
  'p-button-lg': 'size="large"',
  'p-button-secondary': 'severity="secondary"',
  'p-button-success': 'severity="success"',
  'p-button-info': 'severity="info"',
  'p-button-warning': 'severity="warn"',
  'p-button-warn': 'severity="warn"',
  'p-button-danger': 'severity="danger"',
  'p-button-help': 'severity="help"',
  'p-button-contrast': 'severity="contrast"',
};

const DROP_CLASSES = new Set(['p-button-primary', 'p-button-icon-only', 'p-button-plain']);

// Layout/positioning classes that belong on the <p-button> host wrapper
const HOST_CLASS_RE = /^(flex-1|flex-none|flex-auto|grow|shrink|w-full|hidden|block|inline-block|self-|col-span-|order-|m[trblxy]?-|sm:|md:|lg:|xl:)/;

function walk(dir, files = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, files);
    else if (entry.name.endsWith('.html')) files.push(full);
  }
  return files;
}

let filesChanged = 0;
let buttonsFixed = 0;

for (const file of walk(ROOT)) {
  const original = fs.readFileSync(file, 'utf8');

  const updated = original.replace(/<p-button\b([\s\S]*?)>/g, (match, attrs) => {
    const classMatch = attrs.match(/\bclass="([^"]*)"/);
    if (!classMatch) return match;

    const classes = classMatch[1].trim().split(/\s+/).filter(Boolean);
    const hostClasses = [];
    const styleClasses = [];
    const newAttrs = [];
    let needsFluid = false;

    for (const cls of classes) {
      if (FLAG_MAP[cls]) {
        const attr = FLAG_MAP[cls];
        const attrName = attr.split('=')[0];
        if (!attrs.includes(attrName)) newAttrs.push(attr);
      } else if (DROP_CLASSES.has(cls)) {
        continue;
      } else if (HOST_CLASS_RE.test(cls)) {
        hostClasses.push(cls);
        if (cls === 'flex-1' || cls === 'w-full') needsFluid = true;
      } else {
        styleClasses.push(cls);
      }
    }

    if (needsFluid && !attrs.includes('[fluid]')) {
      newAttrs.push('[fluid]="true"');
    }

    // Remove pRipple / pButton (built into <p-button>)
    let nextAttrs = attrs
      .replace(/\s+\bpRipple\b/g, '')
      .replace(/\s+\bpButton\b/g, '');

    // Update or remove class="..."
    if (hostClasses.length > 0) {
      nextAttrs = nextAttrs.replace(/\bclass="[^"]*"/, `class="${hostClasses.join(' ')}"`);
    } else {
      nextAttrs = nextAttrs.replace(/\s*\bclass="[^"]*"/, '');
    }

    // Merge into existing styleClass="..." or add a new one
    if (styleClasses.length > 0) {
      if (/\bstyleClass="([^"]*)"/.test(nextAttrs)) {
        nextAttrs = nextAttrs.replace(/\bstyleClass="([^"]*)"/, (_, existing) =>
          `styleClass="${[existing.trim(), ...styleClasses].filter(Boolean).join(' ')}"`
        );
      } else {
        newAttrs.push(`styleClass="${styleClasses.join(' ')}"`);
      }
    }

    if (newAttrs.length > 0) {
      nextAttrs = `${nextAttrs.trimEnd()} ${newAttrs.join(' ')}`;
    }

    buttonsFixed++;
    return `<p-button${nextAttrs}>`;
  });

  if (updated !== original) {
    fs.writeFileSync(file, updated, 'utf8');
    filesChanged++;
  }
}

console.log(`Updated ${buttonsFixed} <p-button> tags across ${filesChanged} files.`);