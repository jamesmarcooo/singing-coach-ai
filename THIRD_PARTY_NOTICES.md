# Third-party notices

Singing Coach AI is MIT-licensed. This file lists third-party code that has been **ported or
adapted into this repository's source**. Packages that are only installed as npm dependencies
keep their own licence files in `node_modules` and are not listed here.

## pitchy

- **Source:** https://github.com/ianprime0509/pitchy (version 4.1.0)
- **Licence:** MIT
- **Used in:** `src/audio/pitch-core.ts`. The McLeod Pitch Method steps (NSDF normalisation,
  key-maximum picking and parabolic peak refinement) are closely adapted from pitchy's
  `PitchDetector` and rewritten to be allocation-free. pitchy's `Autocorrelator` is still used
  as a dependency.

```
Copyright 2018-2021 Ian Johnson

Permission is hereby granted, free of charge, to any person obtaining a copy of
this software and associated documentation files (the "Software"), to deal in
the Software without restriction, including without limitation the rights to
use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies
of the Software, and to permit persons to whom the Software is furnished to do
so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
