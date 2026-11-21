import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import en from '@/i18n/locales/en/translation.json';
import es from '@/i18n/locales/es/translation.json';

/**
 * The languages the iPhone app declares, and the permission prompts iOS shows
 * in each (docs/mobile.md, "Languages").
 *
 * The web layer owns every string inside the app, but three things are the
 * bundle's alone: the App Store's Languages line, the language iOS gives the
 * WKWebView (so `navigator.languages`, which the i18n detector reads on a
 * first launch), and the purpose strings in the camera and photo prompts.
 * Until 0.53 the bundle declared English only, so a Spanish iPhone got English
 * prompts and the listing read "English" over a full Spanish catalog.
 *
 * File assertions, not device assertions: Swift and the bundle are not built
 * in CI. A simulator set to Spanish (Mexico) is the device check.
 */

// vitest runs with `frontend/` as cwd (see vitest.config.ts `root`).
const read = (rel: string) => readFileSync(resolve(process.cwd(), rel), 'utf8');

const PROJECT = read('ios/App/App.xcodeproj/project.pbxproj');
const INFO_PLIST = read('ios/App/App/Info.plist');
const LANGUAGES = ['en', 'es'] as const;

/** Every `NS…UsageDescription` purpose string in Info.plist, by key. */
function purposeStrings(plist: string): Record<string, string> {
  return Object.fromEntries(
    [...plist.matchAll(/<key>(NS\w+UsageDescription)<\/key>\s*<string>([^<]*)<\/string>/g)].map(
      (match) => [match[1], match[2]]
    )
  );
}

/** A `.strings` file's `"key" = "value";` pairs (comments ignored). */
function stringsFile(source: string): Record<string, string> {
  const withoutComments = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  return Object.fromEntries(
    [...withoutComments.matchAll(/"([^"]+)"\s*=\s*"((?:[^"\\]|\\.)*)"\s*;/g)].map((match) => [
      match[1],
      match[2].replace(/\\"/g, '"'),
    ])
  );
}

const infoPlistStrings = (language: string) =>
  stringsFile(read(`ios/App/App/${language}.lproj/InfoPlist.strings`));

describe('iOS app languages', () => {
  it('declares English and Spanish in Info.plist, with English the development region', () => {
    const declared = INFO_PLIST.match(
      /<key>CFBundleLocalizations<\/key>\s*<array>([\s\S]*?)<\/array>/
    );
    expect(declared, 'CFBundleLocalizations').not.toBeNull();
    const languages = [...declared![1].matchAll(/<string>([^<]+)<\/string>/g)].map((m) => m[1]);
    expect(languages).toEqual([...LANGUAGES]);
    expect(INFO_PLIST).toMatch(/<key>CFBundleDevelopmentRegion<\/key>\s*<string>en<\/string>/);
  });

  it('lists both as known regions of the Xcode project', () => {
    const regions = PROJECT.match(/knownRegions = \(([\s\S]*?)\);/);
    expect(regions).not.toBeNull();
    const known = regions![1]
      .split(',')
      .map((region) => region.trim())
      .filter(Boolean);
    for (const language of LANGUAGES) expect(known, language).toContain(language);
    expect(PROJECT).toMatch(/developmentRegion = en;/);
  });

  it('builds an InfoPlist.strings for each language into the App target', () => {
    const group = PROJECT.match(
      /\/\* InfoPlist\.strings \*\/ = \{\s*isa = PBXVariantGroup;\s*children = \(([\s\S]*?)\);/
    );
    expect(group, 'the InfoPlist.strings variant group').not.toBeNull();
    for (const language of LANGUAGES) {
      expect(group![1], language).toContain(`/* ${language} */`);
      expect(PROJECT).toContain(`path = ${language}.lproj/InfoPlist.strings;`);
    }
    // In the App target's Resources phase, or iOS never sees the files.
    const resources = PROJECT.match(
      /\/\* Resources \*\/ = \{\s*isa = PBXResourcesBuildPhase;[\s\S]*?files = \(([\s\S]*?)\);/
    );
    expect(resources![1]).toContain('InfoPlist.strings in Resources');
  });
});

describe('iOS permission prompts', () => {
  const english = purposeStrings(INFO_PLIST);

  it('has the camera and photo-library purposes in Info.plist', () => {
    expect(Object.keys(english).sort()).toEqual([
      'NSCameraUsageDescription',
      'NSPhotoLibraryUsageDescription',
    ]);
  });

  it.each(LANGUAGES)('gives every purpose in Info.plist a %s string, and no others', (language) => {
    const localized = infoPlistStrings(language);
    expect(Object.keys(localized).sort()).toEqual(Object.keys(english).sort());
    for (const [key, value] of Object.entries(localized)) {
      expect(value.trim(), `${language} ${key}`).not.toBe('');
    }
  });

  it('keeps the English file word for word with Info.plist', () => {
    // Info.plist is what an English (or any undeclared-language) phone falls
    // back to; en.lproj is what an English phone reads. They must not drift.
    expect(infoPlistStrings('en')).toEqual(english);
  });

  it('translates the Spanish file rather than copying the English', () => {
    const spanish = infoPlistStrings('es');
    for (const key of Object.keys(english)) {
      expect(spanish[key], key).not.toBe(english[key]);
    }
  });

  it.each([
    ['en', en],
    ['es', es],
  ] as const)('names the %s buttons the app shows before the prompt', (language, catalog) => {
    // The prompt says "when you tap Take photo"; that must be the button the
    // person just tapped, in their language (plants.photoPicker in the catalog).
    const localized = infoPlistStrings(language);
    expect(localized.NSCameraUsageDescription).toContain(catalog.plants.photoPicker.take);
    expect(localized.NSPhotoLibraryUsageDescription).toContain(catalog.plants.photoPicker.choose);
  });

  it.each(LANGUAGES)('says in %s that location details are removed before upload', (language) => {
    // The privacy promise in docs/mobile.md "Photos" (stripImageMetadata), in
    // both prompts, in both languages.
    const localized = infoPlistStrings(language);
    const phrase = language === 'en' ? /Location details are removed/ : /datos de ubicación/;
    expect(localized.NSCameraUsageDescription).toMatch(phrase);
    expect(localized.NSPhotoLibraryUsageDescription).toMatch(phrase);
  });
});
