# Changelog

## 1.4.0
- Replaced Paprika import with offline `.cinnanone.json` / `.json` recipe-bundle import (file picker, drag-and-drop, paste preview) and added one-tap Recipe Book Backup export.

## 1.3.0
- Added free non-AI recipe import with a Paste Text parser and on-device browser OCR (`tesseract.js`), plus a one-tap No AI fallback when AI scanning fails or credits are depleted.

## 1.2.1
- Fixed recipe and label OCR reporting "scanner is busy" on HTTP 402 depleted-credit errors and skipped redundant fallback retries when credits are exhausted.

## 1.2.0
- Redesigned the tablet Recipe Reader so Ingredients and Method scroll smoothly over the dish photo and metadata, with a pinned slim action bar, one-tap Hide/Show info toggle, and always-visible allergen alerts.

## 1.1.1
- Fixed a Firestore list-query permissions error when detecting linked RememberThings households on sign-in.
