/* Cubby pregnancy data (informational, not medical advice).
   Week-by-week development, antenatal appointment schedules by country, and danger signs.
   Sources are cited per section; see PREGNANCY.md. Week content is general guidance with
   common "size of" comparisons; antenatal schedules summarise official guidance and are editable. */
window.PREG = (function () {
  function tri(w) { return w <= 13 ? 1 : (w <= 27 ? 2 : 3); }

  // week: [size, baby development, what mum may feel]   (weeks 4-41)
  var W = {
    4: ['poppy seed', 'The embryo implants and the placenta begins to form.', 'A missed period; maybe tender breasts or tiredness.'],
    5: ['sesame seed', 'The neural tube (brain and spine) starts to form.', 'Early nausea, fatigue, frequent loo trips.'],
    6: ['lentil', 'The tiny heart begins to beat.', 'Morning sickness and strong smells may start.'],
    7: ['blueberry', 'Arm and leg buds appear; the brain grows fast.', 'Nausea, food aversions, mood swings.'],
    8: ['raspberry', 'Fingers and toes start to form.', 'Bloating, tender breasts, tiredness.'],
    9: ['cherry', 'Essential organs are developing; tiny movements begin.', 'Nausea may peak; emotions run high.'],
    10: ['kumquat', 'Vital organs are formed and starting to work.', 'Possible booking bloods and first checks.'],
    11: ['fig', 'Tooth buds and nail beds form; baby can stretch.', 'Nausea may ease for some; more energy soon.'],
    12: ['lime', 'Reflexes develop; the dating scan is around now.', 'Bump may start to show; nausea easing.'],
    13: ['pea pod', 'Vocal cords and fingerprints form. End of first trimester.', 'Often a calmer, brighter stretch begins.'],
    14: ['lemon', 'Baby can squint, frown and grasp.', 'More energy; appetite returning.'],
    15: ['apple', 'Baby senses light; bones are hardening.', 'Possibly a "glow"; round-ligament twinges.'],
    16: ['avocado', 'Tiny muscles let baby make expressions.', 'Some feel first flutters; antenatal check.'],
    17: ['pomegranate', 'Fat stores begin; the skeleton firms up.', 'Bigger appetite, maybe backache.'],
    18: ['bell pepper', 'Ears are in position; baby hears sounds.', 'Flutters become clearer.'],
    19: ['mango', 'Vernix (protective coating) covers the skin.', 'Round-ligament aches, leg cramps.'],
    20: ['banana', 'Halfway. The anomaly scan is around now.', 'Movements clearer; bump is showing.'],
    21: ['carrot', 'Baby swallows and practises digestion.', 'Stronger kicks, possible heartburn.'],
    22: ['papaya', 'Senses sharpen; baby looks more newborn.', 'Skin changes, maybe stretch marks.'],
    23: ['grapefruit', 'Lungs prepare to breathe air.', 'Swelling in feet/ankles may begin.'],
    24: ['corn cob', 'Baby reaches viability milestones; taste buds form.', 'Glucose test window opens (24-28w).'],
    25: ['cauliflower', 'Baby responds to your voice.', 'Antenatal check; possible backache.'],
    26: ['lettuce', 'Eyes begin to open.', 'Braxton Hicks (practice tightenings) may start.'],
    27: ['cabbage', 'Brain activity increases. End of second trimester.', 'Shortness of breath, trouble sleeping.'],
    28: ['aubergine', 'Baby blinks and has sleep cycles.', 'Bloods/anti-D if needed; count movements.'],
    29: ['butternut squash', 'Muscles and lungs keep maturing.', 'Heartburn, leg cramps, tiredness.'],
    30: ['large carrot', 'Baby can regulate its own temperature better.', 'Backache and waddling are common.'],
    31: ['coconut', 'Baby puts on weight quickly now.', 'Antenatal check; more frequent loo trips.'],
    32: ['squash', 'Baby often moves head-down.', 'Braxton Hicks more noticeable.'],
    33: ['pineapple', 'Bones harden (skull stays soft for birth).', 'Less room means stronger, lower kicks.'],
    34: ['cantaloupe', 'Central nervous system matures.', 'Swelling, fatigue; pack hospital bag soon.'],
    35: ['honeydew melon', 'Kidneys are fully developed.', 'Pelvic pressure; frequent urination.'],
    36: ['romaine lettuce', 'Baby is gaining about 30g a day.', 'Position checked; baby may "drop".'],
    37: ['chard', 'Considered early term; lungs nearly ready.', 'Nesting urge; watch for labour signs.'],
    38: ['leek', 'Firm grasp; organs ready for the outside.', 'Cervix may begin to change.'],
    39: ['small watermelon', 'Full term. Baby keeps adding fat.', 'Any-day-now feeling; rest when you can.'],
    40: ['pumpkin', 'Your due date. Babies arrive on their own schedule.', 'Discuss options if baby is comfy in there.'],
    41: ['pumpkin', 'Most babies come within a week of the due date.', 'Membrane sweep or induction may be offered.']
  };
  var weeks = {};
  Object.keys(W).forEach(function (k) { var w = +k; weeks[w] = { week: w, trimester: tri(w), size: W[k][0], baby: W[k][1], mum: W[k][2] }; });

  // A painting for each "size of a..." comparison, every week from 4 to 41 (founder, 28 Nov 2026:
  // "vibrant and better than the emojis"). The emoji they replace drew differently on every phone,
  // and sixteen weeks had none that was true (a carved jack-o'-lantern at week 40). One painting
  // can serve two sizes that look alike. Nothing is precached: a file is fetched when a screen shows
  // it (her current week on Home and in the week sheets, and the weeks of her own moments, lazily)
  // and the service worker keeps it after that. Never shown after a loss (index.html pregFruitImg),
  // and kept memories stay words only. tools/preg_fruit_check.js holds every week, the files and their weight.
  var SIZE_ART = {
    'poppy seed': 'poppy-seed', 'sesame seed': 'sesame-seed', 'lentil': 'lentil', 'blueberry': 'blueberry',
    'raspberry': 'raspberry', 'cherry': 'cherry', 'kumquat': 'kumquat', 'fig': 'fig', 'lime': 'lime',
    'pea pod': 'pea-pod', 'lemon': 'lemon', 'apple': 'apple', 'avocado': 'avocado', 'pomegranate': 'pomegranate',
    'bell pepper': 'bell-pepper', 'mango': 'mango', 'banana': 'banana', 'carrot': 'carrot', 'papaya': 'papaya',
    'grapefruit': 'grapefruit', 'corn cob': 'corn-cob', 'cauliflower': 'cauliflower', 'lettuce': 'lettuce',
    'cabbage': 'cabbage', 'aubergine': 'aubergine', 'butternut squash': 'butternut-squash', 'large carrot': 'carrot',
    'coconut': 'coconut', 'squash': 'butternut-squash', 'pineapple': 'pineapple', 'cantaloupe': 'cantaloupe',
    'honeydew melon': 'honeydew-melon', 'romaine lettuce': 'lettuce', 'chard': 'chard', 'leek': 'leek',
    'small watermelon': 'small-watermelon', 'pumpkin': 'pumpkin'
  };
  function sizeArt(s) { var k = SIZE_ART[(s || '').toLowerCase()]; return k ? '/app/fruit-art/' + k + '.webp' : ''; }

  /* What's developing and how she might be feeling, weeks 4 to 41 (founder, 28-29 Nov 2026). Only what
     the source says (docs/HEALTH-COPY-RULES.md): every line is [text, source key], and detailSource()
     turns the key into the NHS page it came from. The lines name no one, so the carrier and her partner
     read the same words; only the heading changes. The words are locked: tools/week_detail_check.js
     holds their sha256 against docs/text-locks.json, so an edit is always deliberate. */
  var NHS_WEEK = 'https://www.nhs.uk/best-start-in-life/pregnancy/week-by-week-guide-to-pregnancy/';
  function detailSource(key) {
    var m = /^nhs-week-(\d+)$/.exec(key || '');
    if (m) { var n = +m[1]; return NHS_WEEK + (n <= 12 ? '1st' : n <= 27 ? '2nd' : '3rd') + '-trimester/week-' + n + '/'; }
    if (key === 'nhs-anaemia') return 'https://www.nhs.uk/conditions/iron-deficiency-anaemia/';
    // Reduced movements are urgent at any hour: one line, every week it appears, from the NHS page on movements.
    if (key === 'nhs-movements') return 'https://www.nhs.uk/pregnancy/keeping-well/your-babys-movements/';
    return '';
  }
  var DETAIL = {
    4: { dev: [['About 2mm long, inside a fluid-filled sac.', 'nhs-week-4'], ['The outer layer of cells will become the placenta, which brings oxygen and nutrients.', 'nhs-week-4']],
         feel: [['There may be no symptoms yet.', 'nhs-week-4'], ['A missed period, tiredness, sore breasts and needing to pee more are common early signs.', 'nhs-week-4'], ['Sickness can come at any time of day, not just mornings.', 'nhs-week-4']] },
    5: { dev: [['About 2mm long.', 'nhs-week-5'], ['The brain and spinal cord are starting to take shape.', 'nhs-week-5'], ['The heart is forming and may beat for the first time around now.', 'nhs-week-5']],
         feel: [['Extreme tiredness is common in the first trimester.', 'nhs-week-5'], ['Light bleeding can happen early on. Any bleeding is worth checking with a doctor.', 'nhs-week-5'], ['Around 1 in 5 feel anxious or stressed in pregnancy.', 'nhs-week-5']] },
    6: { dev: [['About 6mm long.', 'nhs-week-6'], ['Arms and legs are starting as small buds.', 'nhs-week-6'], ['The liver, brain, muscles and bones are developing.', 'nhs-week-6']],
         feel: [['Sickness is often worse on waking but can come at any time.', 'nhs-week-6'], ['Tiredness, a metallic taste, sore breasts, headaches and mood swings are common.', 'nhs-week-6'], ['If food won\'t stay down, talk to a midwife or doctor.', 'nhs-week-6']] },
    7: { dev: [['About 10mm long, head to bottom.', 'nhs-week-7'], ['The brain is growing faster than the rest of the body.', 'nhs-week-7'], ['Eyelids are beginning to grow.', 'nhs-week-7']],
         feel: [['Blood volume rises by up to 50% over pregnancy, which can bring extra thirst.', 'nhs-week-7'], ['Bloating, headaches and cramping are common.', 'nhs-week-7'], ['Itching all over is worth mentioning to a midwife or doctor.', 'nhs-week-7']] },
    8: { dev: [['About 16mm long.', 'nhs-week-8'], ['The arms are now longer than the legs.', 'nhs-week-8'], ['Around now the embryo becomes a foetus.', 'nhs-week-8']],
         feel: [['The growing womb can press on the bladder, so more trips to pee.', 'nhs-week-8'], ['Tiredness, sickness, mood swings and bloating are common.', 'nhs-week-8']] },
    9: { dev: [['About 22mm long, head to bottom.', 'nhs-week-9'], ['The face is taking shape, with eyelids, a small mouth and a tongue with taste buds.', 'nhs-week-9'], ['Bones are starting to form.', 'nhs-week-9']],
         feel: [['The pregnancy hormone hCG peaks around now.', 'nhs-week-9'], ['Tiredness and sickness are common, and many start to feel a little better week by week from here.', 'nhs-week-9']] },
    10: { dev: [['About 30mm long.', 'nhs-week-10'], ['Jerky movements can be seen on a scan.', 'nhs-week-10'], ['The heart beats about three times as fast as an adult\'s.', 'nhs-week-10']],
         feel: [['Indigestion, heartburn, bloating and burping are common.', 'nhs-week-10'], ['Coffee or rich, spicy or fatty food can make them worse.', 'nhs-week-10']] },
    11: { dev: [['About 41mm long, head to bottom.', 'nhs-week-11'], ['Fingers and toes are separating, and tiny nails are forming.', 'nhs-week-11'], ['Kicking has begun, though it can\'t be felt for several weeks yet.', 'nhs-week-11']],
         feel: [['Stretching muscles and ligaments can cause pains around the tummy. Severe pain needs a midwife or doctor as soon as possible.', 'nhs-week-11'], ['Feeling hot, sweaty or dizzy is common as blood volume rises.', 'nhs-week-11']] },
    12: { dev: [['About 5.4cm long, head to bottom.', 'nhs-week-12'], ['The skeleton is hardening into bone.', 'nhs-week-12'], ['The sex organs have formed, though most scans can\'t tell the sex yet.', 'nhs-week-12']],
         feel: [['Sickness may be easing and hunger growing.', 'nhs-week-12'], ['Tummy aches, heartburn and dizziness are common.', 'nhs-week-12']] },
    13: { dev: [['About 7.4cm long.', 'nhs-week-13'], ['Movements are becoming more deliberate.', 'nhs-week-13'], ['Some babies suck their thumb, which builds the sucking reflex.', 'nhs-week-13']],
         feel: [['A small bump may show, and needing to pee often should ease.', 'nhs-week-13'], ['Swollen or bleeding gums, nosebleeds, headaches and leg cramps are common.', 'nhs-week-13']] },
    14: { dev: [['About 8.5cm long, head to bottom.', 'nhs-week-14'], ['The head is becoming rounder.', 'nhs-week-14'], ['A midwife may hear the heartbeat with a handheld monitor.', 'nhs-week-14']],
         feel: [['Appetite may come back as tiredness and sickness ease.', 'nhs-week-14'], ['Pains at the sides of the bump, headaches and nosebleeds are common.', 'nhs-week-14']] },
    15: { dev: [['About 10.1cm long, head to bottom.', 'nhs-week-15'], ['Soft body hair (lanugo) is growing, and eyebrows and eyelashes are starting.', 'nhs-week-15'], ['Hearing is starting.', 'nhs-week-15']],
         feel: [['More vaginal discharge is common. If it changes colour, smells, or causes pain or itching, see a midwife or doctor.', 'nhs-week-15'], ['Itching that gets worse, especially at night, is worth telling a midwife or doctor.', 'nhs-week-15']] },
    16: { dev: [['About 11.6cm long, head to bottom.', 'nhs-week-16'], ['Starting to pull faces, and fists can form.', 'nhs-week-16'], ['Arms and legs are moving.', 'nhs-week-16']],
         feel: [['Bloating, constipation and pains at the sides of the bump are common.', 'nhs-week-16'], ['A check around now includes blood pressure and a urine test.', 'nhs-week-16']] },
    17: { dev: [['About 12cm long, head to bottom.', 'nhs-week-17'], ['The eyes can move behind closed lids, and loud noises bring a reaction.', 'nhs-week-17'], ['Fingerprints are forming.', 'nhs-week-17']],
         feel: [['First movements are often felt between 18 and 24 weeks, like bubbling or fluttering.', 'nhs-week-17'], ['Stretch marks are common, affecting up to 8 in 10.', 'nhs-week-17']] },
    18: { dev: [['About 14.2cm long, head to bottom.', 'nhs-week-18'], ['Hearing, swallowing and sucking reflexes are developing.', 'nhs-week-18']],
         feel: [['Lower blood pressure can bring dizziness when standing up quickly.', 'nhs-week-18'], ['A dark line down the tummy is normal and usually fades after birth.', 'nhs-week-18']] },
    19: { dev: [['About 15.3cm long, head to bottom.', 'nhs-week-19'], ['Adult teeth are forming behind the first set.', 'nhs-week-19'], ['Putting on weight.', 'nhs-week-19']],
         feel: [['The hormone relaxin loosens ligaments, so some exercise may feel uncomfortable.', 'nhs-week-19'], ['Tiredness, sleep problems and pelvic pain are common.', 'nhs-week-19']] },
    20: { dev: [['About 25.6cm long, now measured head to heel.', 'nhs-week-20'], ['A white, greasy coating called vernix covers the skin.', 'nhs-week-20'], ['More active, and may suck a thumb.', 'nhs-week-20']],
         feel: [['Halfway there.', 'nhs-week-20'], ['Leg cramps at night are common.', 'nhs-week-20']] },
    21: { dev: [['About 26.7cm long, head to heel.', 'nhs-week-21'], ['Now heavier than the placenta.', 'nhs-week-21'], ['Can hear noises and voices from outside.', 'nhs-week-21']],
         feel: [['Feeling unsteady is common as the bump grows and joints loosen.', 'nhs-week-21'], ['Backache, piles and leg cramps are common.', 'nhs-week-21']] },
    22: { dev: [['About 27.8cm long, head to heel.', 'nhs-week-22'], ['The lungs are developing, and breathing is being practised.', 'nhs-week-22'], ['Taste buds are developing.', 'nhs-week-22']],
         feel: [['Stretch marks on the tummy, thighs or breasts are common.', 'nhs-week-22'], ['Severe pain or any bleeding: call a midwife or doctor straight away.', 'nhs-week-22']] },
    23: { dev: [['About 28.9cm long, head to heel.', 'nhs-week-23'], ['Settling into patterns of sleeping and waking.', 'nhs-week-23'], ['Kicks will become easier to feel over the next few weeks.', 'nhs-week-23']],
         feel: [['Rib pain and breathlessness are common as the ribcage expands.', 'nhs-week-23'], ['Breasts may start to leak colostrum.', 'nhs-week-23'], ['If movements slow down, stop or change, call the midwife or maternity unit straight away, even in the middle of the night.', 'nhs-movements']] },
    24: { dev: [['About 30cm long, head to heel.', 'nhs-week-24'], ['Body proportions are like a newborn\'s, just smaller.', 'nhs-week-24']],
         feel: [['Feeling very hungry is common.', 'nhs-week-24'], ['Aches around the ribs, back and tummy come from loosening ligaments and a growing baby.', 'nhs-week-24']] },
    25: { dev: [['About 34.6cm long, head to heel.', 'nhs-week-25'], ['Very active, and hiccups may be felt.', 'nhs-week-25'], ['Loud noises can bring a jump or a kick.', 'nhs-week-25']],
         feel: [['A puffy face, hands or feet are common. Mention swelling to a midwife or doctor, who will check blood pressure.', 'nhs-week-25'], ['A severe headache, vision problems or pain below the ribs: call a midwife or doctor straight away.', 'nhs-week-25']] },
    26: { dev: [['About 35.6cm long, head to heel.', 'nhs-week-26'], ['The eyes open for the first time, and blinking is being learned.', 'nhs-week-26']],
         feel: [['More tiredness, and feeling clumsy as balance shifts.', 'nhs-week-26'], ['Leg cramps, especially at night.', 'nhs-week-26'], ['If movements slow down, stop or change, call the midwife or maternity unit straight away, even in the middle of the night.', 'nhs-movements']] },
    27: { dev: [['About 36.6cm long, head to heel.', 'nhs-week-27'], ['Getting plumper as fat fills out the skin.', 'nhs-week-27'], ['Organs are maturing for life outside the womb.', 'nhs-week-27']],
         feel: [['Bloating, constipation and snoring are common.', 'nhs-week-27'], ['From 28 weeks, going to sleep on the side is safer for the baby than on the back.', 'nhs-week-27']] },
    28: { dev: [['About 37.6cm long, head to heel.', 'nhs-week-28'], ['The heart beats around 140 times a minute.', 'nhs-week-28'], ['The heartbeat can be heard through a stethoscope.', 'nhs-week-28']],
         feel: [['Heartburn, back strain and swollen ankles, feet or face are common.', 'nhs-week-28'], ['Swelling is worth checking with a midwife, in case of pre-eclampsia, even when feeling well.', 'nhs-week-28']] },
    29: { dev: [['About 38.6cm long, head to heel.', 'nhs-week-29'], ['Fully formed now, with organs maturing and fat building up.', 'nhs-week-29'], ['The vernix coating is starting to disappear.', 'nhs-week-29']],
         feel: [['Breathlessness, leg cramps and more trips to the loo at night are common.', 'nhs-week-29'], ['If movements slow down, stop or change, call the midwife or maternity unit straight away, even in the middle of the night.', 'nhs-movements']] },
    30: { dev: [['About 39.9cm long, head to heel.', 'nhs-week-30'], ['The eyes can now focus.', 'nhs-week-30']],
         feel: [['Trouble sleeping and vivid dreams are common.', 'nhs-week-30'], ['Breathlessness on the stairs is common.', 'nhs-week-30']] },
    31: { dev: [['About 41.1cm long, head to heel.', 'nhs-week-31'], ['Very active: moving, sucking fingers and turning.', 'nhs-week-31'], ['Starting to recognise voices from outside.', 'nhs-week-31']],
         feel: [['Practice contractions (Braxton Hicks) may start: the bump tightens for 20 to 30 seconds, then relaxes.', 'nhs-week-31'], ['Painful or regular contractions can be early labour: contact a midwife or doctor.', 'nhs-week-31']] },
    32: { dev: [['About 42.4cm long, head to heel.', 'nhs-week-32'], ['Likely lying head down by now.', 'nhs-week-32'], ['Adding about 1kg of fat over the next 4 weeks, to keep warm after birth.', 'nhs-week-32']],
         feel: [['More tired than usual, and walking may feel harder.', 'nhs-week-32'], ['If movements slow down, stop or change, call the midwife or maternity unit straight away, even in the middle of the night.', 'nhs-movements']] },
    33: { dev: [['About 43.7cm long, head to heel.', 'nhs-week-33'], ['The brain and nervous system are fully developed.', 'nhs-week-33'], ['The skull bones stay soft and separate until 12 to 18 months after birth.', 'nhs-week-33']],
         feel: [['Painless practice contractions may start. Painful or regular ones: contact a midwife or hospital.', 'nhs-week-33'], ['A heavy feeling low in the pelvis is common.', 'nhs-week-33']] },
    34: { dev: [['About 45cm long, head to heel.', 'nhs-week-34'], ['Curled up, with legs bent towards the chest.', 'nhs-week-34']],
         feel: [['As the baby moves lower, breathlessness and heartburn may ease. Labour may still be weeks away.', 'nhs-week-34'], ['Needing to pee more and leaking colostrum are common.', 'nhs-week-34']] },
    35: { dev: [['About 46.2cm long, head to heel.', 'nhs-week-35'], ['Getting chubbier, to keep warm after birth.', 'nhs-week-35'], ['Movements should stay as strong and regular as before.', 'nhs-week-35']],
         feel: [['Sore ribs from kicks are common.', 'nhs-week-35'], ['Very bad pain under the ribs should be checked by a midwife or doctor.', 'nhs-week-35']] },
    36: { dev: [['About 47.4cm long, head to heel.', 'nhs-week-36'], ['The lungs are probably mature enough to breathe without help.', 'nhs-week-36'], ['Can suck and digest milk.', 'nhs-week-36']],
         feel: [['Small leaks of wee when laughing or coughing are common.', 'nhs-week-36'], ['This week\'s check looks at blood pressure, urine and the size of the bump.', 'nhs-week-36']] },
    37: { dev: [['About 48.6cm long, head to heel.', 'nhs-week-37'], ['Probably big enough and mature enough for life outside the womb.', 'nhs-week-37'], ['About 95% of babies are head down.', 'nhs-week-37']],
         feel: [['Heartburn may ease as the baby drops.', 'nhs-week-37'], ['More discharge, practice contractions and an urge to nest are common.', 'nhs-week-37']] },
    38: { dev: [['About 49.8cm long, head to heel.', 'nhs-week-38'], ['Most of the fine body hair has gone.', 'nhs-week-38'], ['The first poo (meconium) is stored in the bowel.', 'nhs-week-38']],
         feel: [['Feeling frustrated or bored is common.', 'nhs-week-38'], ['A walk outside is fine.', 'nhs-week-38']] },
    39: { dev: [['About 50.7cm long, head to heel.', 'nhs-week-39'], ['A tougher outer layer of skin is forming.', 'nhs-week-39']],
         feel: [['More discharge, back pain and pelvic pressure are common.', 'nhs-week-39'], ['Contractions about 60 seconds long, every 5 minutes: call the midwife or hospital.', 'nhs-week-39'], ['Bleeding, a headache that won\'t go, vision problems or a temperature above 37.5C need urgent advice.', 'nhs-week-39']] },
    40: { dev: [['About 51.2cm long, head to heel.', 'nhs-week-40'], ['Space is tight, but movements should keep their usual pattern.', 'nhs-week-40'], ['If movements slow down, stop or change, call the midwife or maternity unit straight away, even in the middle of the night.', 'nhs-movements']],
         feel: [['Period-like feelings or a low backache can be early signs of labour.', 'nhs-week-40'], ['Practice contractions are common and shouldn\'t hurt.', 'nhs-week-40']] },
    41: { dev: [['An average baby now weighs around 3 to 4kg.', 'nhs-week-41'], ['Overdue babies often have dry, peeling skin, which peels on its own.', 'nhs-week-41']],
         feel: [['Feeling frustrated is very common.', 'nhs-week-41'], ['Up to a week past the due date is usually safe. After 41 weeks, the team will talk about induction.', 'nhs-week-41']] }
  };
  function detail(w) {
    var x = DETAIL[w]; if (!x) return null;
    var out = function (a) { return a.map(function (l) { return { t: l[0], src: l[1] }; }); };
    return { dev: out(x.dev), feel: out(x.feel) };
  }
  // From week 5, where the NHS week page first raises cravings.
  var CRAVINGS = { from: 5, t: 'Some people get food cravings and some don\'t. Craving things that aren\'t food, like soil or ice, can be a sign of low iron (pica), so tell a midwife or doctor.', src: ['nhs-week-5', 'nhs-anaemia'] };
  // docs/HEALTH-COPY-RULES.md rule 5, word for word.
  var CAUTION = 'In an emergency, call your local emergency number straight away. For anything else, please check with your own doctor before acting on health information, including what you read here. Information online can never replace a doctor who knows you.';

  // Antenatal appointment schedules. item: {week, title, note}
  var antenatal = {
    uk: {
      label: 'United Kingdom (NHS)',
      source: 'https://www.nhs.uk/pregnancy/your-pregnancy-care/your-antenatal-appointments/',
      items: [
        { week: 10, title: 'Booking appointment', note: 'History, blood pressure, urine, booking bloods and blood group. (8-12 weeks)' },
        { week: 12, title: 'Dating scan + screening', note: 'Ultrasound to date the pregnancy; combined screening offered. (11-14 weeks)' },
        { week: 16, title: 'Antenatal check', note: 'Blood pressure, urine; review screening results.' },
        { week: 20, title: '20-week (anomaly) scan', note: 'Detailed scan of baby’s development. (18-21 weeks)' },
        { week: 20, title: 'Whooping cough vaccine', note: 'Offered to protect baby (from 16 weeks).' },
        { week: 25, title: 'Antenatal check', note: 'First pregnancy: BP, urine, bump, movements, mood.' },
        { week: 28, title: 'Bloods + anti-D', note: 'Iron and blood group; anti-D if Rh-negative; glucose test if at risk (24-28w).' },
        { week: 31, title: 'Antenatal check', note: 'First pregnancy: BP, urine, bump.' },
        { week: 34, title: 'Antenatal check', note: 'BP, urine, bump; second anti-D if needed.' },
        { week: 36, title: 'Position check', note: 'Check baby’s position; feeding and birth discussion.' },
        { week: 38, title: 'Antenatal check', note: 'BP, urine, bump; discuss going past 40 weeks.' },
        { week: 40, title: 'Antenatal check', note: 'First pregnancy: BP, urine, bump.' },
        { week: 41, title: 'Check + membrane sweep', note: 'Membrane sweep offered; discuss induction.' }
      ]
    },
    us: {
      label: 'United States (ACOG)',
      source: 'https://www.acog.org/womens-health/faqs/prenatal-care',
      note: 'Typical visit cadence: every 4 weeks until 28 weeks, every 2 weeks until 36 weeks, then weekly until birth.',
      items: [
        { week: 9, title: 'First prenatal visit', note: 'History, exam and first-trimester labs. (8-10 weeks)' },
        { week: 12, title: 'Dating / NT scan', note: 'Dating ultrasound; cell-free DNA / NT screening offered. (11-13 weeks)' },
        { week: 20, title: 'Anatomy scan', note: 'Detailed ultrasound of baby’s anatomy. (18-22 weeks)' },
        { week: 26, title: 'Glucose screening', note: 'Gestational diabetes test. (24-28 weeks)' },
        { week: 28, title: 'Visits every 2 weeks', note: 'Anti-D (RhoGAM) if Rh-negative; movement counting.' },
        { week: 30, title: 'Tdap vaccine', note: 'Whooping cough vaccine. (27-36 weeks)' },
        { week: 36, title: 'Group B strep (GBS)', note: 'Swab for GBS; visits become weekly. (36-37 weeks)' },
        { week: 39, title: 'Weekly checks', note: 'Position, BP, urine; discuss labour and birth plan.' }
      ]
    },
    de: {
      label: 'Deutschland (Mutterschaftsrichtlinien)',
      source: 'https://www.g-ba.de/themen/methodenbewertung/ambulant/mutterschaftsrichtlinien/',
      note: 'Vorsorge alle 4 Wochen bis ca. 32. SSW, danach alle 2 Wochen. Drei Ultraschall-Screenings. Mit Frauenarzt/Hebamme bestaetigen.',
      items: [
        { week: 9, title: 'Erstuntersuchung', note: 'Mutterpass, Blutwerte, Blutdruck, Urin. (bis ~10. SSW)' },
        { week: 11, title: '1. Ultraschall', note: 'Datierung und Entwicklung. (9.-12. SSW)' },
        { week: 20, title: '2. Ultraschall', note: 'Organscreening. (19.-22. SSW)' },
        { week: 26, title: 'Zuckertest (oGTT)', note: 'Schwangerschaftsdiabetes-Test. (24.-28. SSW)' },
        { week: 30, title: '3. Ultraschall', note: 'Wachstumskontrolle. (29.-32. SSW)' },
        { week: 32, title: 'Vorsorge alle 2 Wochen', note: 'Blutdruck, Urin, Gewicht, Lage.' },
        { week: 36, title: 'Spaete Vorsorge', note: 'Lage des Babys, Geburtsplanung.' }
      ]
    },
    uae: {
      label: 'United Arab Emirates (DHA / DoH)',
      source: 'https://dha.gov.ae/uploads/052024/Standards%20for%20Obstetric%20and%20Neonatal%20Services2024515150.pdf',
      note: 'Based on DHA Dubai and DoH Abu Dhabi standards (a first, uncomplicated pregnancy is about 10 visits). Exact scans and care vary by emirate and clinic, and most care is private. Confirm your plan with your provider.',
      items: [
        { week: 8, title: 'Booking visit + dating scan', note: 'Registration, history, baseline bloods and blood group; early dating scan to confirm viability and dates. (6-10 weeks)' },
        { week: 12, title: 'NT scan + screening', note: 'Nuchal translucency scan and first-trimester screening. (11-13 weeks)' },
        { week: 16, title: 'Antenatal visit', note: 'Blood pressure, urine; review results.' },
        { week: 20, title: 'Anomaly scan', note: 'Detailed scan of baby’s development. (18-20 weeks)' },
        { week: 26, title: 'Glucose test (OGTT)', note: 'Gestational diabetes screening. (24-28 weeks)' },
        { week: 28, title: 'Visit + anti-D', note: 'Bloods; anti-D if Rh-negative; whooping cough (Tdap) vaccine offered, per clinic.' },
        { week: 32, title: 'Growth check', note: 'Blood pressure, urine, growth and position.' },
        { week: 36, title: 'GBS swab + position', note: 'Group B strep swab (35-37 weeks); check baby’s position; birth planning.' },
        { week: 38, title: 'Late checks', note: 'Blood pressure, position; visits more frequent near term.' },
        { week: 40, title: 'Due-date check', note: 'Discuss going past your due date.' }
      ]
    },
    ca: {
      label: 'Canada (SOGC-aligned)',
      source: 'https://www.pregnancyinfo.ca/',
      note: 'Care varies by province and provider (family doctor, OB or midwife). Typically every 4-6 weeks to ~30 weeks, every 2-3 weeks to 36 weeks, then weekly. Confirm your plan locally.',
      items: [
        { week: 8, title: 'First prenatal visit', note: 'History, blood pressure, urine, prenatal bloods and blood group. (8-12 weeks)' },
        { week: 12, title: 'Dating + NT scan', note: 'First-trimester screening and a dating ultrasound. (11-14 weeks)' },
        { week: 16, title: 'Antenatal visit', note: 'Blood pressure, urine; review screening results.' },
        { week: 20, title: 'Anatomy ultrasound', note: 'Detailed scan of baby’s anatomy. (18-22 weeks)' },
        { week: 26, title: 'Glucose challenge test', note: 'Gestational diabetes screening. (24-28 weeks)' },
        { week: 28, title: 'Visit + anti-D + Tdap', note: 'Rh immune globulin if Rh-negative; whooping cough (Tdap) vaccine from ~27 weeks.' },
        { week: 32, title: 'Antenatal visit', note: 'Growth, blood pressure and position.' },
        { week: 36, title: 'Group B strep (GBS) swab', note: 'GBS screening; visits become more frequent. (35-37 weeks)' },
        { week: 38, title: 'Antenatal visit', note: 'Position, blood pressure and birth planning.' },
        { week: 40, title: 'Due-date check', note: 'Discuss options if baby arrives later than expected.' }
      ]
    },
    au: {
      label: 'Australia (Pregnancy Care Guidelines)',
      source: 'https://www.health.gov.au/resources/pregnancy-care-guidelines/part-b-core-practices-in-pregnancy-care/antenatal-visits',
      note: 'About 10 visits for a first pregnancy, ~7 if you have been pregnant before. First visit by 10 weeks; every 4-6 weeks, more often from ~28 weeks.',
      items: [
        { week: 8, title: 'First (booking) visit', note: 'History, blood pressure, urine, booking bloods and blood group. (by 10 weeks)' },
        { week: 12, title: 'Dating scan + screening', note: 'Ultrasound to date the pregnancy; first-trimester combined screening offered. (11-13 weeks)' },
        { week: 16, title: 'Antenatal visit', note: 'Blood pressure, urine; review screening results.' },
        { week: 20, title: 'Morphology (anomaly) scan', note: 'Detailed scan of baby’s development. (18-22 weeks)' },
        { week: 26, title: 'Glucose test (OGTT)', note: 'Gestational diabetes screening. (24-28 weeks)' },
        { week: 28, title: 'Visit + anti-D + whooping cough', note: 'Bloods; anti-D if Rh-negative; whooping cough (pertussis) vaccine, recommended 20-32 weeks.' },
        { week: 32, title: 'Antenatal visit', note: 'Growth, blood pressure and urine.' },
        { week: 34, title: 'Antenatal visit', note: 'Second anti-D if Rh-negative; position.' },
        { week: 36, title: 'Antenatal visit', note: 'Check baby’s position; birth planning.' },
        { week: 38, title: 'Antenatal visit', note: 'Blood pressure, urine and growth.' },
        { week: 40, title: 'Antenatal visit', note: 'Discuss going past 40 weeks.' }
      ]
    },
    nz: {
      label: 'New Zealand (LMC / Ministry of Health)',
      source: 'https://www.health.govt.nz/your-health/pregnancy-and-kids',
      note: 'Midwife-led (Lead Maternity Carer). Booking by ~10 weeks, then about every 4 weeks to 28 weeks, every 2-3 weeks to 36 weeks, then weekly to birth.',
      items: [
        { week: 10, title: 'Register with your LMC (midwife)', note: 'History, blood pressure, urine, booking bloods and blood group; supplements. (by 10 weeks)' },
        { week: 12, title: 'Dating + screening scan', note: 'Ultrasound to date the pregnancy; first-trimester screening offered. (11-14 weeks)' },
        { week: 16, title: 'Antenatal visit', note: 'Blood pressure, urine; review results.' },
        { week: 20, title: 'Anatomy scan', note: 'Detailed scan of baby’s development. (18-21 weeks)' },
        { week: 26, title: 'Glucose screening', note: 'Gestational diabetes test. (24-28 weeks)' },
        { week: 28, title: 'Visit + anti-D + whooping cough', note: 'Anti-D if Rh-negative; whooping cough (pertussis) vaccine, free from ~16 weeks.' },
        { week: 32, title: 'Antenatal visit', note: 'Growth, blood pressure and position.' },
        { week: 36, title: 'Antenatal visit', note: 'Position; birth plan; group B strep discussion.' },
        { week: 38, title: 'Weekly checks begin', note: 'Blood pressure, urine and position.' },
        { week: 40, title: 'Due-date check', note: 'Discuss options if baby arrives later than expected.' }
      ]
    },
    ie: {
      label: 'Ireland (HSE Maternity & Infant Care)',
      source: 'https://www2.hse.ie/pregnancy-birth/pregnancy-care/care-appointments/',
      note: 'Combined Care: your GP and the maternity hospital share your care, free under the Maternity and Infant Care Scheme. GP first visit before 12 weeks plus about 5 more, alternating with hospital visits.',
      items: [
        { week: 10, title: 'GP first visit', note: 'History, blood pressure, urine and bloods; register for the Maternity and Infant Care Scheme. (before 12 weeks)' },
        { week: 12, title: 'Hospital booking + dating scan', note: 'History, bloods and blood group; dating scan offered. (8-12 weeks)' },
        { week: 16, title: 'Antenatal visit', note: 'Blood pressure, urine; review screening results.' },
        { week: 20, title: 'Anomaly scan (hospital)', note: 'Detailed fetal anatomy scan. (20-22 weeks)' },
        { week: 24, title: 'Antenatal visit', note: 'Blood pressure, urine and growth.' },
        { week: 28, title: 'Visit + anti-D', note: 'Anti-D if Rh-negative; whooping cough vaccine offered (16-36 weeks); glucose test if indicated.' },
        { week: 32, title: 'Antenatal visit', note: 'Growth, blood pressure and position.' },
        { week: 36, title: 'Antenatal visit', note: 'Position; birth planning.' },
        { week: 38, title: 'Antenatal visit', note: 'Blood pressure, urine and growth.' },
        { week: 40, title: 'Late check', note: 'Discuss going past your due date.' }
      ]
    },
    in: {
      label: 'India (MoHFW)',
      source: 'https://pmsma.mohfw.gov.in/',
      note: 'MoHFW recommends at least 4 antenatal visits (more if advised); free specialist ANC on the 9th of each month under PMSMA in the 2nd and 3rd trimester. Confirm your plan with your provider.',
      items: [
        { week: 8, title: '1st ANC + registration', note: 'Register early (within 12 weeks); history, blood pressure, urine, bloods and blood group; iron and folic acid; first Td (tetanus) dose.' },
        { week: 12, title: 'Dating / NT scan', note: 'Ultrasound to date the pregnancy; first-trimester screening offered. (11-14 weeks)' },
        { week: 16, title: 'Td (tetanus) 2nd dose', note: 'Second Td at least 4 weeks after the first; continue iron, folic acid and calcium.' },
        { week: 20, title: '2nd ANC + anomaly scan', note: 'Detailed scan; blood pressure, urine, weight. (18-22 weeks)' },
        { week: 26, title: 'Glucose test (DIPSI)', note: 'Gestational diabetes screening. (24-28 weeks)' },
        { week: 30, title: '3rd ANC (PMSMA specialist)', note: 'Blood pressure, urine, growth and fetal heart. (28-34 weeks)' },
        { week: 36, title: '4th ANC', note: 'Position, growth, birth and transport plan. (36 weeks to term)' }
      ]
    },
    fr: {
      label: 'France (Assurance Maladie)',
      source: 'https://www.ameli.fr/assure/sante/devenir-parent/grossesse',
      note: '7 mandatory prenatal consultations (one before the end of month 3, then monthly from the 4th to 9th month), 3 ultrasounds and an early prenatal interview (EPP). Covered 100%.',
      items: [
        { week: 10, title: '1st consultation + declaration', note: 'Before the end of the 3rd month; history, bloods, pregnancy declaration; early prenatal interview (EPP) offered.' },
        { week: 12, title: '1st ultrasound (dating + nuchal)', note: 'Dating and nuchal translucency. (11-13 weeks)' },
        { week: 16, title: '2nd consultation', note: 'Blood pressure, urine, growth.' },
        { week: 22, title: '2nd ultrasound (morphology)', note: 'Detailed anatomy scan. (around 22 weeks)' },
        { week: 25, title: '3rd consultation + glucose test', note: 'Blood pressure, urine; OGTT 24-28 weeks if indicated.' },
        { week: 29, title: '4th consultation', note: 'Anti-D if Rh-negative; whooping cough (coqueluche) vaccine recommended (20-36 weeks).' },
        { week: 32, title: '3rd ultrasound (growth) + 5th consultation', note: 'Growth and position. (around 32 weeks)' },
        { week: 36, title: '6th consultation + anaesthesia consult', note: 'Position; birth planning; anaesthesia consultation.' },
        { week: 39, title: '7th consultation', note: 'Final checks; discuss labour.' }
      ]
    },
    it: {
      label: 'Italy (Agenda della Gravidanza / SSN)',
      source: 'https://www.iss.it/en/-/gravidanzafisiologicalg',
      note: 'Free exams under the SSN per the Agenda della Gravidanza. Obstetric visit by week 10; visit, blood and urine roughly monthly. Two ultrasounds covered (1st and 2nd trimester).',
      items: [
        { week: 9, title: 'First obstetric visit', note: 'History, blood pressure, urine, booking bloods and blood group. (by week 10)' },
        { week: 12, title: 'First-trimester scan + screening', note: 'Dating; combined/NT screening offered. (11-13 weeks)' },
        { week: 16, title: 'Antenatal visit', note: 'Blood pressure, urine; review results.' },
        { week: 20, title: 'Morphology scan', note: 'Detailed anatomy scan. (19-21 weeks)' },
        { week: 26, title: 'Glucose test (OGTT)', note: 'Gestational diabetes screening if indicated. (24-28 weeks)' },
        { week: 28, title: 'Antenatal visit', note: 'Blood pressure, urine; anti-D if Rh-negative; whooping cough vaccine (27-36 weeks).' },
        { week: 32, title: 'Antenatal visit', note: 'Growth, position (third-trimester scan only if indicated).' },
        { week: 36, title: 'Antenatal visit + GBS swab', note: 'Vaginal and rectal swab (36-37 weeks); birth planning.' },
        { week: 40, title: 'Late check', note: 'Discuss going past your due date.' }
      ]
    },
    es: {
      label: 'Spain (SEGO / Seguridad Social)',
      source: 'https://www.sego.es/',
      note: 'Public care shared between the midwife (matrona) and obstetrician; visits about every 4-6 weeks; three ultrasounds (12, 20, 32-34 weeks). Varies by autonomous community.',
      items: [
        { week: 9, title: 'First visit with matrona', note: 'History, blood pressure, urine, booking bloods and blood group. (before 12 weeks)' },
        { week: 12, title: 'First-trimester scan + screening', note: 'Dating; Down syndrome risk screening. (11-14 weeks)' },
        { week: 16, title: 'Antenatal visit (matrona)', note: 'Blood pressure, urine; review results.' },
        { week: 20, title: 'Morphology scan', note: 'Detailed anatomy scan. (18-22 weeks)' },
        { week: 26, title: 'Glucose test (O’Sullivan)', note: 'Gestational diabetes screening. (24-28 weeks)' },
        { week: 28, title: 'Antenatal visit', note: 'Anti-D if Rh-negative; whooping cough vaccine (27-36 weeks).' },
        { week: 33, title: 'Third-trimester scan', note: 'Growth and wellbeing. (32-34 weeks)' },
        { week: 36, title: 'Antenatal visit + GBS swab', note: 'Group B strep (35-37 weeks); position; birth plan.' },
        { week: 40, title: 'Late check', note: 'Discuss going past your due date.' }
      ]
    },
    nl: {
      label: 'Netherlands (Verloskundige / KNOV)',
      source: 'https://www.knov.nl/',
      note: 'Midwife-led (verloskundige). Register by ~8-10 weeks; visits about every 4 weeks, then every 2 weeks, then weekly near term. Two scans for a low-risk pregnancy (dating 10-12, anomaly 20).',
      items: [
        { week: 8, title: 'First appointment with midwife', note: 'History, blood pressure, booking bloods and blood group. (7-9 weeks)' },
        { week: 11, title: 'Dating scan', note: 'Confirms due date; NIPT or combined screening offered. (10-12 weeks)' },
        { week: 16, title: 'Antenatal visit', note: 'Blood pressure, urine; how you are feeling.' },
        { week: 20, title: '20-week anomaly scan (SEO)', note: 'Detailed anatomy scan.' },
        { week: 22, title: 'Whooping cough vaccine (22-wekenprik)', note: 'Maternal pertussis vaccine offered from about 22 weeks.' },
        { week: 27, title: 'Antenatal visit', note: 'Growth, blood pressure; glucose test if indicated.' },
        { week: 30, title: 'Antenatal visit + anti-D', note: 'Anti-D if Rh-negative (around 30 weeks); growth, position.' },
        { week: 34, title: 'Antenatal visit', note: 'Position; birth plan (home or hospital).' },
        { week: 36, title: 'Antenatal visit', note: 'More frequent checks begin.' },
        { week: 40, title: 'Due-date check', note: 'Discuss going overdue.' }
      ]
    },
    jp: {
      label: 'Japan (Maternal & Child Health Handbook)',
      source: 'https://www.mhlw.go.jp/english/',
      note: 'After your pregnancy is confirmed you receive the Maternal and Child Health Handbook (boshi techo) and about 14 subsidised checkups: roughly every 4 weeks to week 23, every 2 weeks to week 35, then weekly to birth.',
      items: [
        { week: 8, title: 'First checkup + register boshi techo', note: 'History, blood pressure, urine, bloods and blood group. (8-11 weeks)' },
        { week: 12, title: 'Dating / early scan + screening', note: 'Date the pregnancy; screening offered. (11-13 weeks)' },
        { week: 16, title: 'Antenatal checkup', note: 'Blood pressure, urine, weight (every 4 weeks).' },
        { week: 20, title: 'Anatomy scan', note: 'Detailed scan of baby’s development.' },
        { week: 26, title: 'Glucose screening', note: 'Gestational diabetes test. (24-28 weeks)' },
        { week: 28, title: 'Checkups every 2 weeks begin', note: 'Blood pressure, urine, growth.' },
        { week: 32, title: 'Antenatal checkup', note: 'Growth, position.' },
        { week: 36, title: 'GBS swab + weekly checkups begin', note: 'Position; birth planning. (33-37 weeks)' },
        { week: 40, title: 'Due-date checkup', note: 'Discuss going overdue.' }
      ]
    },
    kr: {
      label: 'South Korea (NHIS)',
      source: 'https://www.nhis.or.kr/english/index.do',
      note: 'Universal cover via NHIS, with a Happiness Card toward prenatal costs. Standard schedule: about every 4 weeks to 28 weeks, every 2 weeks to 36 weeks, then weekly to birth.',
      items: [
        { week: 8, title: 'First prenatal visit + register', note: 'History, blood pressure, urine, bloods and blood group. (8-10 weeks)' },
        { week: 12, title: 'Dating + first-trimester screening', note: 'Date the pregnancy; chromosomal screening offered. (11-13 weeks)' },
        { week: 16, title: 'Antenatal visit', note: 'Blood pressure, urine.' },
        { week: 20, title: 'Anatomy scan', note: 'Detailed scan of baby’s development. (18-22 weeks)' },
        { week: 26, title: 'Glucose tolerance test', note: 'Gestational diabetes screening. (24-28 weeks)' },
        { week: 28, title: 'Visits every 2 weeks begin', note: 'Blood pressure, urine; anti-D if Rh-negative.' },
        { week: 32, title: 'Antenatal visit', note: 'Growth, position.' },
        { week: 36, title: 'Group B strep test + weekly visits begin', note: 'Position; birth planning. (35-37 weeks)' },
        { week: 40, title: 'Due-date check', note: 'Discuss going overdue.' }
      ]
    },
    generic: {
      label: 'General (WHO-aligned)',
      source: 'https://www.who.int/publications/i/item/9789241549912',
      note: 'A sensible default of antenatal contacts. Always follow your own provider’s plan; edit to match.',
      items: [
        { week: 12, title: 'Booking + dating scan', note: 'First visit, baseline checks and a dating ultrasound.' },
        { week: 20, title: 'Anomaly scan', note: 'Detailed mid-pregnancy ultrasound.' },
        { week: 26, title: 'Glucose screening', note: 'Gestational diabetes test (24-28 weeks).' },
        { week: 30, title: 'Antenatal check', note: 'Blood pressure, urine, growth and movements.' },
        { week: 34, title: 'Antenatal check', note: 'Growth, position and birth planning.' },
        { week: 36, title: 'Group B strep / position', note: 'GBS where offered; check baby’s position.' },
        { week: 38, title: 'Late checks', note: 'More frequent checks as you approach birth.' },
        { week: 40, title: 'Due date check', note: 'Discuss options if baby arrives later than expected.' }
      ]
    },
    custom: {
      label: 'Your own plan',
      source: '',
      note: 'Build your own visit list, the way your provider has set it out. Add each appointment as you go.',
      items: []
    }
  };

  // Urgent warning signs (CDC HEAR HER). Informational; "seek care" not "diagnose".
  var dangerSigns = {
    source: 'https://www.cdc.gov/hearher/maternal-warning-signs/',
    note: 'Call your midwife, doctor or emergency number straight away if you notice any of these. Trust your instincts.',
    items: [
      'A headache that won’t go away or gets worse',
      'Dizziness or fainting',
      'Changes in vision (flashing lights, blurring, blind spots)',
      'Fever of 38°C / 100.4°F or higher',
      'Extreme swelling of your hands or face',
      'Trouble breathing or chest pain / a racing heart',
      'Severe belly pain that doesn’t go away',
      'Your baby’s movements stopping or slowing down',
      'Vaginal bleeding or fluid leaking',
      'Severe swelling, redness or pain in one leg',
      'Severe nausea and vomiting (can’t keep fluids down)',
      'Thoughts of harming yourself or your baby'
    ]
  };

  // Common pregnancy conditions. Informational only; every threshold cites an official
  // source and is shown as a "common guideline" the user confirms with their own provider.
  var conditions = {
    gdm: {
      label: 'Gestational diabetes',
      source: 'https://www.nice.org.uk/guidance/ng3',
      sourceUS: 'https://www.acog.org/womens-health/faqs/gestational-diabetes',
      note: 'If you test your blood glucose at home, your team will give you your own target range. These are common guideline targets, always confirm yours with your midwife or diabetes team.',
      // capillary (finger-prick) glucose targets
      targets: {
        mmol: { fasting: 5.3, post1: 7.8, post2: 6.4 },  // NICE NG3 (mmol/L)
        mgdl: { fasting: 95,  post1: 140, post2: 120 }    // ACOG (mg/dL)
      }
    },
    bp: {
      label: 'Blood pressure',
      source: 'https://www.nice.org.uk/guidance/ng133',
      note: 'Raised blood pressure can be a sign of pre-eclampsia. These are common thresholds, not a diagnosis. Always follow your own provider’s advice.',
      raised: { sys: 140, dia: 90 },
      severe: { sys: 160, dia: 110 },
      symptoms: [
        'A bad headache that will not go away',
        'Vision changes: flashing lights, blurring or spots',
        'Sudden swelling of your face, hands or feet',
        'Pain just below your ribs',
        'Feeling generally very unwell'
      ]
    },
    supplements: {
      source: 'https://www.nhs.uk/pregnancy/keeping-well/vitamins-supplements-and-nutrition/',
      note: 'Common pregnancy supplements and medicines. Only take what your provider recommends for you, and follow their dose.',
      suggestions: ['Folic acid', 'Vitamin D', 'Iron', 'Low-dose aspirin', 'Pregnancy multivitamin', 'Insulin', 'Metformin', 'Levothyroxine']
    },
    nausea: {
      label: 'Nausea and vomiting',
      source: 'https://www.nhs.uk/pregnancy/related-conditions/complications/severe-vomiting/',
      note: 'Some nausea and vomiting is common in pregnancy. If you cannot keep food or fluids down, are losing weight, or feel very unwell, contact your midwife or doctor. Severe sickness can be treated.'
    }
  };

  return { weeks: weeks, antenatal: antenatal, dangerSigns: dangerSigns, conditions: conditions, tri: tri, sizeArt: sizeArt,
    detail: detail, detailSource: detailSource, cravings: CRAVINGS, caution: CAUTION };
})();
