/**
 * =============================================================================
 * ePalika - Nepali Unicode Smart Transliteration Engine
 * Converts Romanized English to Devanagari Nepali Unicode in real-time as you type.
 * बाणगंगा नगरपालिका - आन्तरिक नियन्त्रण प्रणाली
 * =============================================================================
 */

(function (window) {
    'use strict';

    // Extensive Dictionary for Instant Perfect Match of Common Nepali Names & Surnames
    const NEPALI_NAME_DICT = {
        // First Names
        'bhaktaraj': 'भक्तराज',
        'bhakta': 'भक्त',
        'ram': 'राम',
        'shyam': 'श्याम',
        'hari': 'हरि',
        'gita': 'गीता',
        'geeta': 'गीता',
        'sita': 'सीता',
        'seeta': 'सीता',
        'krishna': 'कृष्ण',
        'bishnu': 'विष्णु',
        'vishnu': 'विष्णु',
        'shiva': 'शिव',
        'laxmi': 'लक्ष्मी',
        'lakshmi': 'लक्ष्मी',
        'laxman': 'लक्ष्मण',
        'bharat': 'भरत',
        'satrughan': 'शत्रुघ्न',
        'narayan': 'नारायण',
        'ganesh': 'गणेश',
        'govinda': 'गोविन्द',
        'gobinda': 'गोविन्द',
        'madhav': 'माधव',
        'keshav': 'केशव',
        'arjun': 'अर्जुन',
        'bhim': 'भीम',
        'kiran': 'किरण',
        'roshan': 'रोशन',
        'arun': 'अरुण',
        'suresh': 'सुरेश',
        'santosh': 'सन्तोष',
        'santos': 'सन्तोष',
        'mahesh': 'महेश',
        'dinesh': 'दिनेश',
        'ramesh': 'रमेश',
        'rajesh': 'राजेश',
        'raj': 'राज',
        'kumar': 'कुमार',
        'prasad': 'प्रसाद',
        'bahadur': 'बहादुर',
        'manoj': 'मनोज',
        'sunil': 'सुनिल',
        'anil': 'अनिल',
        'bikash': 'विकास',
        'vikash': 'विकास',
        'vikas': 'विकास',
        'sanjay': 'सञ्जय',
        'deepak': 'दीपक',
        'dipak': 'दिपक',
        'prakash': 'प्रकाश',
        'binod': 'विनोद',
        'vinod': 'विनोद',
        'kamal': 'कमल',
        'bimal': 'विमल',
        'nirmal': 'निर्मल',
        'nabaraj': 'नवराज',
        'navaraj': 'नवराज',
        'ishwor': 'ईश्वर',
        'iswor': 'ईश्वर',
        'badri': 'बद्री',
        'rudra': 'रुद्र',
        'damodar': 'दामोदर',
        'ganga': 'गंगा',
        'jamuna': 'जमुना',
        'maya': 'माया',
        'kumari': 'कुमारी',
        'devi': 'देवी',
        'shanti': 'शान्ति',
        'sarita': 'सरिता',
        'sunita': 'सुनिता',
        'anita': 'अनिता',
        'sushila': 'सुशीला',
        'parbati': 'पार्वती',
        'radha': 'राधा',
        'pratima': 'प्रतिमा',
        'pramila': 'प्रमिला',
        'sarmila': 'शर्मिला',
        'sabitra': 'साबित्रा',
        'manju': 'मञ्जु',
        'kabita': 'कविता',
        'sabina': 'सविना',
        'puja': 'पूजा',
        'pooja': 'पूजा',
        'rupa': 'रूपा',
        'punam': 'पूनम',
        'poonam': 'पूनम',
        'manisha': 'मनिषा',
        'asmita': 'अस्मिता',
        'anjana': 'अञ्जना',
        'sandhya': 'सन्ध्या',
        'alisha': 'अलिशा',
        'sagar': 'सागर',
        'bijay': 'विजय',
        'vijay': 'विजय',
        'nabin': 'नवीन',
        'navin': 'नवीन',
        'rabin': 'रबिन',
        'shankar': 'शंकर',
        'mukesh': 'मुकेश',
        'naresh': 'नरेश',
        'umesh': 'उमेश',
        'dhan': 'धन',
        'dharma': 'धर्म',
        'durga': 'दुर्गा',
        'indra': 'इन्द्र',
        'som': 'सोम',
        'bhanu': 'भानु',
        'jagdish': 'जगदीश',
        'janak': 'जनक',
        'jagat': 'जगत',
        'madan': 'मदन',
        'madhu': 'मधु',
        'mukunda': 'मुकुन्द',
        'muna': 'मुना',
        'nanda': 'नन्द',
        'narendra': 'नरेन्द्र',
        'netra': 'नेत्र',
        'om': 'ओम',
        'padam': 'पदम',
        'pradeep': 'प्रदीप',
        'pradip': 'प्रदिप',
        'prahlad': 'प्रह्लाद',
        'pramod': 'प्रमोद',
        'purushottam': 'पुरुषोत्तम',
        'rajendra': 'राजेन्द्र',
        'rajkumar': 'राजकुमार',
        'ranjit': 'रणजीत',
        'ratna': 'रत्न',
        'ravindra': 'रविन्द्र',
        'rabindra': 'रविन्द्र',
        'rishi': 'ऋषि',
        'ritu': 'ऋतु',
        'riddhi': 'ऋद्धि',
        'rin': 'ऋण',
        'rita': 'रिता',
        'rina': 'रिना',
        'rima': 'रिमा',
        'riya': 'रिया',
        'gauri': 'गौरी',
        'karmachari': 'कर्मचारी',
        'rohit': 'रोहित',
        'sachin': 'सचिन',
        'samir': 'समीर',
        'sandip': 'सन्दीप',
        'saroj': 'सरोज',
        'satish': 'सतीश',
        'saurav': 'सौरभ',
        'sekhar': 'शेखर',
        'shashi': 'शशि',
        'shishir': 'शिशिर',
        'shobha': 'शोभा',
        'sudhir': 'सुधीर',
        'sujan': 'सुजन',
        'suman': 'सुमन',
        'sushant': 'सुशान्त',
        'sushil': 'सुशील',
        'tanka': 'टंक',
        'tara': 'तारा',
        'thakur': 'ठाकुर',
        'tirtha': 'तीर्थ',
        'tulsi': 'तुलसी',
        'ujjwal': 'उज्ज्वल',
        'upendra': 'उपेन्द्र',
        'uttam': 'उत्तम',
        'yadav': 'यादव',
        'yam': 'यम',
        'yubaraj': 'युवराज',
        'yuvaraj': 'युवराज',

        // Surnames / Castes
        'joshi': 'जोशी',
        'sharma': 'शर्मा',
        'pandit': 'पण्डित',
        'shah': 'शाह',
        'shahi': 'शाही',
        'chand': 'चन्द',
        'jha': 'झा',
        'mishra': 'मिश्र',
        'mandal': 'मण्डल',
        'tharu': 'थारु',
        'mahato': 'महतो',
        'gupta': 'गुप्त',
        'sah': 'साह',
        'shrestha': 'श्रेष्ठ',
        'adhikari': 'अधिकारी',
        'adhikary': 'अधिकारी',
        'bhattarai': 'भट्टराई',
        'pokharel': 'पोखरेल',
        'pokhrel': 'पोखरेल',
        'thapa': 'थापा',
        'magar': 'मगर',
        'gurung': 'गुरुङ',
        'tamang': 'तामाङ',
        'rai': 'राई',
        'limbu': 'लिम्बु',
        'chaudhary': 'चौधरी',
        'chaudhari': 'चौधरी',
        'bhandari': 'भण्डारी',
        'pandey': 'पाण्डे',
        'pande': 'पाण्डे',
        'subedi': 'सुवेदी',
        'regmi': 'रेग्मी',
        'karki': 'कार्की',
        'khadka': 'खड्का',
        'paudel': 'पौडेल',
        'poudel': 'पौडेल',
        'poudyal': 'पौड्याल',
        'dahal': 'दाहाल',
        'acharya': 'आचार्य',
        'bhatta': 'भट्ट',
        'bhatt': 'भट्ट',
        'ghimire': 'घिमिरे',
        'bista': 'विष्ट',
        'kc': 'केसी',
        'oli': 'ओली',
        'kharel': 'खरेल',
        'bhusal': 'भुसाल',
        'khanal': 'खनाल',
        'rijal': 'रिजाल',
        'parajuli': 'पराजुली',
        'basnet': 'बस्नेत',
        'singh': 'सिंह',
        'giri': 'गिरी',
        'puri': 'पुरी',
        'rawal': 'रावल',
        'chhetri': 'क्षेत्री',
        'baniya': 'बानियाँ',
        'devkota': 'देवकोटा',
        'bastola': 'बास्तोला',
        'sapkot': 'सापकोटा',
        'sapkota': 'सापकोटा',
        'tiwari': 'तिवारी',
        'upadhyay': 'उपाध्याय',
        'upadhyaya': 'उपाध्याय',
        'pathak': 'पाठक',
        'neupane': 'न्यौपाने',
        'kattel': 'कट्टेल',
        'kafle': 'काफ्ले',
        'luitel': 'लुइटेल',
        'timilsina': 'तिमल्सिना',
        'timalsina': 'तिमल्सिना',
        'dhamala': 'धमाला',
        'panta': 'पन्त',
        'koirala': 'कोइराला',
        'baral': 'बराल',
        'aryal': 'अर्याल',
        'kandel': 'कँडेल',
        'dangi': 'डाँगी',
        'gharti': 'घर्ती',
        'rokaya': 'रोकाया',
        'budha': 'बुढा',
        'pun': 'पुन',
        'ale': 'अले',
        'rana': 'राणा',
        'bogati': 'बोगटी',
        'basyal': 'बस्याल',
        'belbase': 'बेलबासे',
        'marasini': 'मरासिनी',
        'khan': 'खान',
        'alam': 'आलम',
        'ansari': 'अन्सारी',
        'miya': 'मियाँ',
        'dhakal': 'ढकाल',
        'gyawali': 'ज्ञावली',
        'kashyap': 'कश्यप',

        // Places & Municipal Terms
        'nepal': 'नेपाल',
        'banganga': 'बाणगंगा',
        'kapilvastu': 'कपिलवस्तु',
        'kapilbastu': 'कपिलवस्तु',
        'lumbini': 'लुम्बिनी',
        'jitpur': 'जीतपुर',
        'ward': 'वडा',
        'karyalaya': 'कार्यालय',
        'nagarpalika': 'नगरपालिका',
        'epalika': 'इपालिका'
    };

    // Phonetic Rules Table
    const CONSONANTS = {
        'ksha': 'क्ष', 'chhya': 'क्ष', 'chha': 'छ',
        'gya': 'ज्ञ', 'gy': 'ज्ञ्', 'tra': 'त्र', 'tr': 'त्र्',
        'shra': 'श्र', 'shr': 'श्र्',
        'chh': 'छ्', 'kh': 'ख्', 'gh': 'घ्', 'ch': 'च्',
        'jh': 'झ्', 'th': 'थ्', 'dh': 'ध्', 'bh': 'भ्',
        'sh': 'श्', 'shh': 'ष्', 'ph': 'फ्', 'ng': 'ङ्',
        'yn': 'ञ्', 'Th': 'ठ्', 'Dh': 'ढ्',
        'k': 'क्', 'g': 'ग्', 'j': 'ज्', 't': 'त्', 'd': 'द्',
        'T': 'ट्', 'D': 'ड्', 'n': 'न्', 'N': 'ण्', 'p': 'प्',
        'f': 'फ्', 'b': 'ब्', 'm': 'म्', 'y': 'य्', 'r': 'र्',
        'l': 'ल्', 'v': 'व्', 'w': 'व्', 's': 'स्', 'h': 'ह्'
    };

    const VOWEL_MATRAS = {
        'aa': 'ा', 'A': 'ा',
        'ee': 'ी', 'I': 'ी',
        'oo': 'ू', 'U': 'ू',
        'ai': 'ै', 'au': 'ौ',
        'a': '', // schwa clears virama
        'i': 'ि', 'u': 'ु', 'e': 'े', 'o': 'ो',
        'ri': 'ृ'
    };

    const INDEPENDENT_VOWELS = {
        'aa': 'आ', 'A': 'आ',
        'ee': 'ई', 'I': 'ई',
        'oo': 'ऊ', 'U': 'ऊ',
        'ai': 'ऐ', 'au': 'औ',
        'a': 'अ', 'i': 'इ', 'u': 'उ', 'e': 'ए', 'o': 'ओ',
        'ri': 'ऋ'
    };

    const DIGITS = {
        '0': '०', '1': '१', '2': '२', '3': '३', '4': '४',
        '5': '५', '6': '६', '7': '७', '8': '८', '9': '९'
    };

    /**
     * Algorithmic Phonetic Transliteration of a single word
     */
    function phoneticConvert(word) {
        if (!word) return '';
        // Round 3: a capital without a sound of its own counts as the small letter ("Shree", "Bikram", "RAM"). Kept: A I U (long vowels), T D N (retroflex), M H (signs);
        // the signs and N cannot begin a Nepali word, so there they are ordinary letters too.
        if (word.length > 1 && !/[a-z]/.test(word)) word = word.toLowerCase();
        word = word.replace(/[BCEFGJKLOPQRSVWXYZ]/g, c => c.toLowerCase()).replace(/^[MHN]/, c => c.toLowerCase());

        // Check if digits
        let res = '';
        let i = 0;
        let lastWasConsonantWithVirama = false;

        while (i < word.length) {
            const ch = word[i];

            // Digits
            if (DIGITS[ch] !== undefined) {
                res += DIGITS[ch];
                lastWasConsonantWithVirama = false;
                i++;
                continue;
            }

            // Explicit halant / virama escape
            if (ch === '\\' || ch === '_') {
                if (res.length > 0 && !res.endsWith('्')) {
                    res += '्';
                }
                lastWasConsonantWithVirama = true;
                i++;
                continue;
            }

            // Anusvara (M or am/an)
            if (ch === 'M') {
                res += 'ं';
                lastWasConsonantWithVirama = false;
                i++;
                continue;
            }
            if (ch === 'H') {
                res += 'ः';
                lastWasConsonantWithVirama = false;
                i++;
                continue;
            }

            // Check 4-char, 3-char, 2-char, 1-char combinations
            const slice4 = word.substr(i, 4);
            const slice3 = word.substr(i, 3);
            const slice2 = word.substr(i, 2);
            const slice1 = word.substr(i, 1);

            // Check Vowels
            let matchedVowel = null;
            let vowelLen = 0;
            const riIsConsonant = slice2 === 'ri' && !lastWasConsonantWithVirama;   // ृ only directly after a consonant (krishna, amrit)
            if (VOWEL_MATRAS[slice2] !== undefined && !riIsConsonant) {
                matchedVowel = slice2;
                vowelLen = 2;
            } else if (VOWEL_MATRAS[slice1] !== undefined) {
                matchedVowel = slice1;
                vowelLen = 1;
            }

            if (matchedVowel !== null) {
                if (lastWasConsonantWithVirama) {
                    // Replace virama with matra
                    res = res.slice(0, -1) + VOWEL_MATRAS[matchedVowel];
                } else {
                    // Independent initial vowel
                    res += INDEPENDENT_VOWELS[matchedVowel] || matchedVowel;
                }
                lastWasConsonantWithVirama = false;
                i += vowelLen;
                continue;
            }

            // Check Consonants
            let matchedConsonant = null;
            let cLen = 0;
            if (CONSONANTS[slice4] !== undefined) {
                matchedConsonant = CONSONANTS[slice4];
                cLen = 4;
            } else if (CONSONANTS[slice3] !== undefined) {
                matchedConsonant = CONSONANTS[slice3];
                cLen = 3;
            } else if (CONSONANTS[slice2] !== undefined) {
                matchedConsonant = CONSONANTS[slice2];
                cLen = 2;
            } else if (CONSONANTS[slice1] !== undefined) {
                matchedConsonant = CONSONANTS[slice1];
                cLen = 1;
            }

            if (matchedConsonant !== null) {
                res += matchedConsonant;
                lastWasConsonantWithVirama = matchedConsonant.endsWith('्');
                i += cLen;
                continue;
            }

            // Other character (symbols, punctuation, etc.)
            res += ch;
            lastWasConsonantWithVirama = false;
            i++;
        }

        // Natural Nepali convention: A trailing virama at the end of a word is stripped
        // (e.g. "bhaktaraj" -> भक्तराज not भक्तराज्; "ram" -> राम not राम्)
        if (res.endsWith('्')) {
            res = res.slice(0, -1);
        }

        return res;
    }

    /**
     * Transliterate a single word (Checks dictionary first, then algorithm)
     */
    function transliterateWord(word) {
        if (!word) return '';
        // If entirely non-ASCII (already Nepali), keep as is
        if (!/[a-zA-Z]/.test(word)) return word;

        const lower = word.toLowerCase();
        if (NEPALI_NAME_DICT[lower]) {
            return NEPALI_NAME_DICT[lower];
        }

        return phoneticConvert(word);
    }

    /**
     * Transliterate a full text string
     */
    function transliterateText(text) {
        if (!text) return '';
        // Tokenize by words and spaces/punctuation
        return text.replace(/([a-zA-Z0-9_\\]+)/g, function (match) {
            return transliterateWord(match);
        });
    }

    /**
     * Attach smart live transliteration to an input or textarea
     * Converts Romanized words into Nepali Unicode on Space, Enter, Tab, Blur, or Paste.
     */
    function attach(input, options = {}) {
        if (!input || input.__nepaliUnicodeAttached) return;
        input.__nepaliUnicodeAttached = true;

        let enabled = options.enabled !== undefined ? options.enabled : true;
        // PROPOSAL: a stored value the user has not touched is never converted (Tab, Enter and leaving the field did that)
        const pristine = () => input.dataset.loaded !== undefined && input.value === input.dataset.loaded;

        // Visual indicator / toggle button if requested
        if (options.showToggle !== false) {
            const toggleContainer = document.createElement('span');
            toggleContainer.className = 'unicode-toggle-pill';
            toggleContainer.title = 'नेपाली युनिकोड (क्लिक गरेर अन/अफ गर्नुहोस् वा Ctrl+G थिच्नुहोस्)';
            toggleContainer.innerHTML = `<span class="badge ${enabled ? 'bg-success' : 'bg-secondary'} user-select-none" style="cursor:pointer; font-size:0.7rem;"><i class="fa-solid fa-keyboard me-1"></i>${enabled ? 'नेपाली युनिकोड' : 'English'}</span>`;

            toggleContainer.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                enabled = !enabled;
                updateToggleUI();
                input.focus();
            });

            function updateToggleUI() {
                const badge = toggleContainer.querySelector('.badge');
                if (badge) {
                    badge.className = `badge ${enabled ? 'bg-success' : 'bg-secondary'} user-select-none`;
                    badge.innerHTML = `<i class="fa-solid fa-keyboard me-1"></i>${enabled ? 'नेपाली युनिकोड' : 'English'}`;
                }
            }

            if (input.parentNode) {
                input.parentNode.style.position = 'relative';
            }
        }

        // Helper: Convert Roman word immediately before cursor
        function convertWordAtCursor(target, addSuffix = ' ') {
            const val = target.value;
            const cursorPos = target.selectionStart;
            const textBefore = val.slice(0, cursorPos);
            const match = textBefore.match(/([a-zA-Z]+)$/);
            if (match) {
                const word = match[1];
                const converted = transliterateWord(word);
                const wordStart = cursorPos - word.length;
                const newText = val.slice(0, wordStart) + converted + addSuffix + val.slice(cursorPos);
                target.value = newText;
                const newCursor = wordStart + converted.length + addSuffix.length;
                target.setSelectionRange(newCursor, newCursor);
                target.dispatchEvent(new Event('input', { bubbles: true }));
                return true;
            }
            return false;
        }

        // Keydown: Trigger transliteration on Space, Enter, Tab, Comma, Period
        input.addEventListener('keydown', function (e) {
            // Toggle with Ctrl + G
            if (e.ctrlKey && (e.key === 'g' || e.key === 'G')) {
                e.preventDefault();
                enabled = !enabled;
                if (options.onToggle) options.onToggle(enabled);
                return;
            }

            if (!enabled) return;

            // When user hits Space
            if (e.key === ' ' || e.key === 'Spacebar' || e.code === 'Space') {
                if (convertWordAtCursor(this, ' ')) {
                    e.preventDefault();
                }
            } else if (e.key === 'Enter') {
                if (!pristine() && convertWordAtCursor(this, '')) {
                    e.preventDefault();
                }
            } else if (e.key === 'Tab') {
                // Convert word before cursor before tab moves focus to the next field
                if (!pristine()) convertWordAtCursor(this, '');
            } else if (e.key === ',' || e.key === '।') {
                if (convertWordAtCursor(this, e.key + ' ')) {
                    e.preventDefault();
                }
            }
        });

        // Live input: handles mobile keyboard space, punctuation, or multi-word pasting
        input.addEventListener('input', function (e) {
            if (!enabled) return;
            const val = this.value;

            // If any English word is followed by a space, newline, or punctuation, convert that word!
            if (/[a-zA-Z]/.test(val) && /([a-zA-Z]+)(\s|[।,.-])/m.test(val)) {
                const start = this.selectionStart;
                const converted = val.replace(/([a-zA-Z]+)(\s|[।,.-])/g, function (match, word, sep) {
                    return transliterateWord(word) + sep;
                });
                if (converted !== val) {
                    const diff = converted.length - val.length;
                    this.value = converted;
                    const newPos = Math.max(0, (start || converted.length) + diff);
                    if (this.setSelectionRange && typeof start === 'number') {
                        this.setSelectionRange(newPos, newPos);
                    }
                }
            }
        });

        // On blur (leaving the field), convert any remaining Roman word immediately
        input.addEventListener('blur', function () {
            if (!enabled) return;
            const val = this.value;
            if (val && !pristine() && /[a-zA-Z]/.test(val)) {
                this.value = transliterateText(val);
                this.dispatchEvent(new Event('input', { bubbles: true }));
            }
        });

        // On paste, convert all Roman words immediately
        input.addEventListener('paste', function () {
            if (!enabled) return;
            setTimeout(() => {
                const val = input.value;
                if (val && /[a-zA-Z]/.test(val)) {
                    input.value = transliterateText(val);
                    input.dispatchEvent(new Event('input', { bubbles: true }));
                }
            }, 10);
        });

        return {
            toggle: () => { enabled = !enabled; return enabled; },
            isEnabled: () => enabled,
            convertNow: () => {
                if (input.value && /[a-zA-Z]/.test(input.value)) {
                    input.value = transliterateText(input.value);
                }
            }
        };
    }

    // Public API
    window.NepaliUnicode = {
        transliterateWord: transliterateWord,
        transliterateText: transliterateText,
        attach: attach,
        dictionary: NEPALI_NAME_DICT
    };

})(window);
