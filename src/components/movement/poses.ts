/**
 * 原创二维运动图解，坐标系 320 × 208。t 是单程幅度 (0..1)，不是训练速度或幅度处方。
 * 用关节旋转/固定支点求姿态，而非对照片做淡入淡出。按库 ID 显式注册，绝不按名字猜动作。
 */
export type Point = [number, number];
export type Line = [Point, Point];
export type Gear = 'plate' | 'dumbbell' | 'wheel' | 'bar' | 'handle' | 'pair';
export type Pose = {
  hip: Point;
  shoulder: Point;
  /** 从近到远；正面图将第二侧镜像。 */
  leg: Line;
  arm: Line;
  farLeg?: Line;
  farArm?: Line;
  front?: boolean;
  headTilt?: number;
  shoeTilt?: number;
  load?: Gear;
  bench?: Line[];
  rods?: Line[];
  cable?: Line;
  extraCables?: Line[];
  grip?: number;
  // 有固定支点的动作，例如引体，轨迹跟踪身体而非手。
  marker?: Point;
  breath?: number;
};
type Motion = { phases: [string, string]; at: (t: number) => Pose; fullCycle?: true };
const library = new Map<string, Motion>();
function add(ids: string[], phases: Motion['phases'], at: Motion['at'], fullCycle?: true): void {
  const motion = { phases, at, fullCycle };
  for (const id of ids) library.set(id, motion);
}
export const movement = (exerciseId: string) => library.get(exerciseId);

export function around([x, y]: Point, length: number, degrees: number): Point {
  const a = degrees * Math.PI / 180;
  return [x + Math.cos(a) * length, y + Math.sin(a) * length];
}

// 侧视图中只有一个方向可屈曲的关节。固定两端时由两段的长度反求肘/膝。
function joint(a: Point, b: Point, side: 1 | -1, length: number): Point {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const d = Math.max(0.001, Math.hypot(dx, dy));
  const k = side * Math.sqrt(Math.max(0, length * length - d * d / 4)) / d;
  return [(a[0] + b[0]) / 2 - dy * k, (a[1] + b[1]) / 2 + dx * k];
}

const standing: Pick<Pose, 'hip' | 'shoulder' | 'leg'> = {
  hip: [148, 102], shoulder: [148, 50], leg: [[152, 142], [148, 181]],
};
const pullBar: Line = [[102, 40], [218, 40]];

function bench(t: number, incline: boolean, barbell: boolean): Pose {
  const shoulder: Point = incline ? [108, 95] : [108, 121];
  const hip: Point = incline ? [155, 122] : [162, 121];
  // 侧向投影：上臂向外打开，杠铃仅从肩上方移至胸线，不绕肘画半圆。
  const hand: Point = [shoulder[0] + (incline ? 13 : 18) * t, shoulder[1] - 60 + (incline ? 49 : 48) * t];
  const elbow: Point = [hand[0], hand[1] + 30];
  return {
    hip, shoulder, headTilt: incline ? -60 : -90, leg: [[205, 136], [208, 181]],
    arm: [elbow, hand], load: barbell ? 'plate' : 'dumbbell',
    bench: [[[76, incline ? 90 : 136], [155, 136]], [[155, 136], [181, 136]]],
    rods: [[[100, incline ? 105 : 136], [100, 187]], [[164, 136], [164, 187]],
      [[84, 187], [116, 187]], [[148, 187], [180, 187]]],
  };
}
add(['bb-bench', 'ext-barbell-bench-press-medium-grip'], ['控制下放', '向上推起'], t => bench(t, false, true));
add(['db-bench'], ['控制下放', '向上推起'], t => bench(t, false, false));
add(['incline-db', 'ext-incline-dumbbell-press'], ['控制下放', '向上推起'], t => bench(t, true, false));

function squat(t: number, goblet: boolean): Pose {
  const ankle: Point = [159, 181];
  const knee = around(ankle, 42, -86 + t * 25);
  const hip = around(knee, 43, -95 - t * 84);
  const shoulder = around(hip, 53, -87 + t * (goblet ? 17 : 23));
  const hand = around(shoulder, goblet ? 21 : 6, goblet ? 23 : 180);
  return {
    hip, shoulder, leg: [knee, ankle], headTilt: t * 14,
    arm: [around(shoulder, 26, goblet ? 70 : 126), hand], load: goblet ? 'dumbbell' : 'plate',
  };
}
add(['bb-squat', 'ext-barbell-squat'], ['屈髋屈膝', '蹬地起身'], t => squat(t, false));
add(['goblet-squat', 'ext-goblet-squat'], ['抱铃下蹲', '蹬地起身'], t => squat(t, true));

function hinge(t: number, dumbbell: boolean, conventional = false): Pose {
  const ankle: Point = [156, 181];
  const knee = around(ankle, 42, -82 + (conventional ? 12 : 0) * t);
  const hip = around(knee, 42, -105 - (conventional ? 65 : 39) * t);
  const shoulder = around(hip, 52, -90 + (conventional ? 52 : 64) * t);
  const hand: Point = [169, shoulder[1] + Math.sqrt(58 ** 2 - (169 - shoulder[0]) ** 2)];
  return {
    hip, shoulder, headTilt: t * 47, leg: [knee, ankle],
    arm: [joint(shoulder, hand, 1, 29), hand], load: dumbbell ? 'dumbbell' : 'plate',
  };
}
add(['rdl', 'ext-romanian-deadlift'], ['髋部后移', '伸髋站起'], t => hinge(t, false));
add(['db-rdl'], ['髋部后移', '伸髋站起'], t => hinge(t, true));
add(['ext-barbell-deadlift'], ['蹬地站起', '屈髋还原'], t => hinge(1 - t, false, true));

function row(t: number, single: boolean): Pose {
  const shoulder: Point = single ? [182, 99] : [174, 86];
  const elbow = around(shoulder, 31, 93 + t * (single ? 105 : 87));
  const hand = around(elbow, 28, 90 - t * 7);
  return {
    shoulder, hip: [129, 110], headTilt: single ? 68 : 48, leg: [[148, 143], [142, 181]],
    arm: [elbow, hand], load: single ? 'dumbbell' : 'plate',
    ...(single ? {
      farArm: [[195, 122], [205, 146]] as Line, farLeg: [[128, 145], [92, 144]] as Line,
      bench: [[[83, 154], [218, 154]]] as Line[],
      rods: [[[105, 155], [105, 187]], [[202, 155], [202, 187]]] as Line[],
    } : {}),
  };
}
add(['bb-row', 'ext-bent-over-barbell-row'], ['屈肘上拉', '缓慢下放'], t => row(t, false));
add(['db-row'], ['单臂上拉', '缓慢下放'], t => row(t, true));

add(['seated-row', 'cable-row', 'ext-seated-cable-rows'], ['拉向腹部', '伸臂还原'], t => {
  const shoulder: Point = [118, 72], hand: Point = [176 - 43 * t, 89 + t * 15];
  return {
    shoulder, hip: [120, 125], leg: [[164, 116], [200, 148]],
    arm: [joint(shoulder, hand, 1, 31), hand], load: 'handle',
    cable: [hand, [244, 100]],
    bench: [[[98, 138], [145, 138]], [[217, 134], [195, 163]]], shoeTilt: -48,
    rods: [[[121, 138], [121, 187]], [[244, 65], [244, 187]], [[100, 187], [248, 187]]],
  };
});

function press(t: number, seated: boolean): Pose {
  const shoulder: Point = [160, 76], elbow = around([179, 76], 28, 43 - 118 * t);
  const hand = around(elbow, 29, -90);
  return {
    front: true, shoulder, hip: [160, 118], leg: seated ? [[190, 134], [191, 181]] : [[176, 150], [181, 181]],
    arm: [elbow, hand], load: seated ? 'pair' : 'bar',
    ...(seated ? { bench: [[[121, 138], [199, 138]]] as Line[], rods: [[[160, 138], [160, 187]]] as Line[] } : {}),
  };
}
add(['ohp', 'ext-barbell-shoulder-press'], ['上推过顶', '控制下放'], t => press(t, false));
add(['db-shoulder-press', 'ext-seated-dumbbell-press'], ['上推过顶', '控制下放'], t => press(t, true));

add(['lateral-raise', 'ext-side-lateral-raise'], ['向两侧抬起', '控制下放'], t => {
  const elbow = around([179, 56], 30, 78 - t * 78);
  return {
    front: true, shoulder: [160, 56], hip: [160, 104], leg: [[174, 144], [180, 181]],
    arm: [elbow, around(elbow, 28, 72 - t * 72)], load: 'pair',
  };
});
add(['pullup', 'ext-pullups'], ['引体上拉', '控制下放'], t => {
  const shoulder: Point = [160, 89 - 43 * t], hand: Point = [196, 40];
  return {
    front: true, shoulder, hip: [160, 132 - 43 * t],
    leg: [[172, 156 - 43 * t], [167, 174 - 43 * t]], arm: [joint([179, shoulder[1]], hand, 1, 26), hand],
    rods: [pullBar], marker: shoulder,
  };
});
add(['lat-pulldown', 'ext-wide-grip-lat-pulldown'], ['下拉至胸前', '控制回放'], t => {
  const hand: Point = [201, 30 + t * 58];
  const elbow = around([179, 82], 29, -67 + t * 130);
  return {
    front: true, shoulder: [160, 82], hip: [160, 128], leg: [[188, 145], [192, 181]],
    arm: [elbow, hand],
    cable: [[160, 4], [160, hand[1]]], load: 'handle', bench: [[[120, 145], [200, 145]]], rods: [[[160, 145], [160, 187]]],
  };
});

function curl(t: number, load: Gear): Pose {
  const elbow: Point = [152, 80];
  return { ...standing, arm: [elbow, around(elbow, 30, 76 - 137 * t)], load };
}
add(['bb-curl', 'ext-barbell-curl'], ['屈肘弯举', '控制下放'], t => curl(t, 'plate'));
add(['db-curl', 'ext-dumbbell-bicep-curl'], ['屈肘弯举', '控制下放'], t => curl(t, 'dumbbell'));
add(['triceps-pushdown', 'ext-triceps-pushdown'], ['伸肘下压', '屈肘还原'], t => {
  const elbow: Point = [153, 80], hand = around(elbow, 30, -20 + t * 95);
  return {
    ...standing, arm: [elbow, hand], cable: [[209, 25], hand],
    rods: [[[228, 187], [228, 25]], [[228, 25], [209, 25]], [[208, 187], [240, 187]]], load: 'handle',
  };
});

add(['leg-extension', 'ext-leg-extensions'], ['伸膝抬起', '控制下放'], t => {
  const knee: Point = [185, 133], ankle = around(knee, 46, 88 - 85 * t);
  return {
    hip: [137, 128], shoulder: [123, 76], leg: [knee, ankle], shoeTilt: -85 * t,
    arm: [[118, 105], [126, 131]], bench: [[[101, 71], [123, 141]], [[123, 141], [181, 141]]],
    rods: [[[139, 141], [139, 187]], [[123, 187], [197, 187]], [knee, ankle]], marker: ankle,
  };
});
add(['leg-curl', 'ext-lying-leg-curls'], ['屈膝勾起', '控制回落'], t => {
  const knee: Point = [124, 121], ankle = around(knee, 46, 180 + 106 * t);
  return {
    hip: [168, 115], shoulder: [219, 122], headTilt: 84, leg: [knee, ankle], shoeTilt: 87 + 106 * t,
    arm: [[225, 147], [246, 136]], bench: [[[125, 131], [169, 126]], [[169, 126], [221, 135]]],
    rods: [[[136, 131], [136, 187]], [[210, 135], [210, 187]], [knee, ankle]], marker: ankle,
  };
});
add(['leg-press', 'ext-leg-press'], ['屈膝回收', '蹬起踏板'], t => {
  const hip: Point = [120, 148], ankle: Point = [185 - 24 * t, 88 + 24 * t];
  return {
    hip, shoulder: [80, 111], headTilt: -37,
    arm: [[82, 142], [105, 154]], leg: [joint(hip, ankle, -1, 45), ankle], shoeTilt: -49,
    bench: [[[52, 107], [113, 166]], [[113, 166], [146, 166]],
      [[ankle[0] - 11, ankle[1] - 29], [ankle[0] + 29, ankle[1] + 11]]],
    rods: [[[126, 184], [248, 62]], [[94, 187], [224, 187]]], marker: ankle,
  };
});

function calf(t: number, machine: boolean): Pose {
  const lift = 11 * t;
  const shoulder: Point = [149 + 4 * t, 48 - lift];
  return {
    hip: [149 + 4 * t, 102 - lift], shoulder, leg: [[153 + 4 * t, 141 - lift], [149 + 4 * t, 181 - lift]],
    arm: machine ? [[174, 66 - lift], [178, 37 - lift]] : [[154, 79 - lift], [158, 107 - lift]],
    ...(machine ? {
      rods: [[[203, 13], [203, 187]], [[143, 37 - lift], [203, 37 - lift]]] as Line[],
      bench: [[[141, 37 - lift], [160, 37 - lift]]] as Line[],
    } : {}), shoeTilt: 35 * t, marker: shoulder,
  };
}
add(['calf-raise', 'ext-standing-calf-raises'], ['提起脚跟', '缓慢落下'], t => calf(t, true));
add(['bw-calf-raise'], ['提起脚跟', '缓慢落下'], t => calf(t, false));

function bridge(t: number, elevated: boolean): Pose {
  const shoulder: Point = elevated ? [100, 128] : [100, 173];
  const hip = around(shoulder, 54, elevated ? 37 - 37 * t : -21 * t);
  const ankle: Point = [198, 181];
  return {
    hip, shoulder, headTilt: elevated ? -56 : -90, leg: [joint(hip, ankle, -1, 47), ankle],
    arm: elevated ? [around(shoulder, 31, 32 - t * 43), [hip[0], hip[1] - 9]] : [[130, 180], [157, 180]],
    ...(elevated ? {
      bench: [[[58, 141], [101, 141]]] as Line[], rods: [[[80, 141], [80, 187]]] as Line[], load: 'plate' as const,
    } : {}), marker: hip,
  };
}
add(['hip-thrust', 'ext-barbell-hip-thrust'], ['伸髋上推', '控制下放'], t => bridge(t, true));
add(['glute-bridge'], ['抬起髋部', '缓慢落下'], t => bridge(t, false));

add(['pushup', 'ext-pushups'], ['屈肘下放', '推起身体'], t => {
  const ankle: Point = [80, 174], hip = around(ankle, 78, -23 + t * 19);
  const shoulder = around(hip, 55, -23 + t * 19), hand: Point = [202, 182];
  return {
    hip, shoulder, headTilt: 67 + t * 19, leg: [around(ankle, 39, -23 + t * 19), ankle],
    arm: [joint(shoulder, hand, 1, 31), hand], shoeTilt: 73, marker: shoulder,
  };
});
add(['plank', 'ext-plank'], ['稳定支撑', '均匀呼吸'], t => ({
  hip: [141, 162], shoulder: [200, 151], headTilt: 79, leg: [[100, 170], [59, 176]],
  arm: [[201, 182], [232, 182]], shoeTilt: 73, breath: t,
}));
add(['hanging-leg-raise', 'ext-hanging-leg-raise'], ['收腹举腿', '控制下放'], t => {
  const hip: Point = [142, 118], knee = around(hip, 32, 90 - 90 * t);
  const ankle = around(knee, 31, 90 - 90 * t);
  return {
    hip, shoulder: [142, 76], leg: [knee, ankle], shoeTilt: -90 * t,
    arm: [[141, 47], [141, 21]], rods: [[[119, 21], [161, 21]]], marker: ankle,
  };
});
add(['ab-wheel', 'ext-ab-roller'], ['向前滚出', '收回滚轮'], t => {
  // 膝盖与滚轮接地，双臂全程伸展；轮心横坐标由臂长得出。
  const knee: Point = [92, 181], hip = around(knee, 41, -79 + 58 * t);
  const shoulder = around(hip, 53, -24 + 12 * t);
  const hand: Point = [shoulder[0] + Math.sqrt(58 ** 2 - (173 - shoulder[1]) ** 2), 173];
  const elbow: Point = [(shoulder[0] + hand[0]) / 2, (shoulder[1] + hand[1]) / 2];
  return {
    hip, shoulder, headTilt: 66 + t * 12, leg: [knee, [57, 169]],
    arm: [elbow, hand], shoeTilt: 55, load: 'wheel',
  };
});

// Front foot and elevated rear foot remain on their supports throughout. Not a bilateral squat.
add(['bulgarian-split-squat'], ['屈膝下放', '前脚推起'], t => {
  const frontAnkle: Point = [176, 180], rearAnkle: Point = [82, 135];
  const hip: Point = [145 - 5 * t, 106 + 29 * t];
  const shoulder = around(hip, 52, -84 + 10 * t);
  const elbow = around(shoulder, 26, 85), hand = around(elbow, 26, 86);
  return {
    hip, shoulder, leg: [joint(hip, frontAnkle, -1, 43), frontAnkle],
    farLeg: [joint(hip, rearAnkle, -1, 42), rearAnkle], arm: [elbow, hand],
    load: 'dumbbell', bench: [[[60, 141], [101, 141]]], rods: [[[70, 142], [70, 188]], [[97, 142], [97, 188]]],
  };
});

// Standing high-cable pull; the hands finish near the face, not at the abdomen.
add(['face-pull', 'ext-face-pull'], ['拉向面部', '控制还原'], t => {
  const anchor: Point = [258, 61];
  const hand: Point = [219 - 53 * t, 62 - 11 * t];
  const elbow: Point = [184 - 40 * t, 59 + 11 * Math.sin(Math.PI * t)];
  return {
    ...standing, arm: [elbow, hand], cable: [hand, anchor],
    rods: [[[259, 38], [259, 188]]], load: 'handle',
  };
});


// The back pad slides on a straight rail, while the feet stay on the inclined platform.
add(['hack-squat'], ['沿轨道下放', '蹬踏板起身'], t => {
  const ankle: Point = [188, 178];
  const hip: Point = [147 + 17 * t, 107 + 32 * t];
  const shoulder: Point = [hip[0] - 25, hip[1] - 49];
  const hand: Point = [shoulder[0] + 13, shoulder[1] - 6];
  return {
    hip, shoulder, leg: [joint(hip, ankle, -1, 44), ankle], shoeTilt: -13,
    arm: [[shoulder[0] + 24, shoulder[1] + 18], hand],
    bench: [[[shoulder[0] - 10, shoulder[1] + 2], [hip[0] - 10, hip[1] + 2]], [[174, 188], [218, 177]]],
    rods: [[[87, 24], [170, 184]], [[72, 187], [218, 187]]], marker: hip,
  };
});

// Assisted pull-up: fixed grip, moving knee pad, and support explicitly different from a free hang.
add(['assisted-pullup'], ['沉肩上拉', '随辅助垫缓慢下放'], t => {
  const hand: Point = [154, 34];
  const shoulder: Point = [145, 101 - 48 * t];
  const hip: Point = [145, shoulder[1] + 48];
  const knee: Point = [168, hip[1] + 22];
  const ankle: Point = [134, knee[1] + 4];
  return {
    hip, shoulder, leg: [knee, ankle], farLeg: [[knee[0] - 8, knee[1] - 3], [ankle[0] - 8, ankle[1] - 3]],
    arm: [joint(shoulder, hand, -1, 36), hand],
    bench: [[[135, knee[1] + 7], [177, knee[1] + 7]]],
    rods: [[[108, 34], [198, 34]], [[109, 36], [109, 188]], [[110, knee[1] + 9], [138, knee[1] + 9]]],
    marker: hip,
  };
});

// A full two-step cycle, not a stationary lunge played backwards. Camera follows the hips.
add(['walking-lunge'], ['前腿承重，后腿跟进', '换腿迈步'], fraction => {
  const phase = (fraction % 1 + 1) % 1 * 2;
  const u = phase % 1;
  const lerp = (a: number, b: number, v: number) => a + (b - a) * v;
  const front: Point = [lerp(184, 109, u), 182];
  const swing = Math.min(1, Math.max(0, (u - .25) / .72));
  const rear: Point = [lerp(109, 184, swing), 182 - 18 * Math.sin(swing * Math.PI)];
  const depth = u < .33 ? Math.sin(u / .33 * Math.PI) : 0;
  const hip: Point = [146, 109 + 22 * depth];
  const shoulder = around(hip, 51, -82 + 8 * depth);
  const leg: Line = [joint(hip, front, -1, 43), front];
  const stepping: Line = [joint(hip, rear, -1, 43), rear];
  const elbow = around(shoulder, 25, 88);
  return {
    hip, shoulder, leg: phase < 1 ? leg : stepping, farLeg: phase < 1 ? stepping : leg,
    arm: [elbow, around(elbow, 25, 88)], load: 'dumbbell', marker: hip,
  };
}, true);

// Machine pads move with the knees while the pelvis stays on the seat.
add(['hip-abduction'], ['双膝向外打开', '缓慢合拢'], t => {
  const knee: Point = [179 + 28 * t, 146 - 6 * t], ankle: Point = [181 + 24 * t, 177];
  return {
    front: true, hip: [160, 118], shoulder: [160, 69], leg: [knee, ankle],
    arm: [[187, 103], [192, 123]], bench: [[[124, 130], [196, 130]], [[knee[0] + 8, knee[1] - 10], [knee[0] + 8, knee[1] + 9]], [[312 - knee[0], knee[1] - 10], [312 - knee[0], knee[1] + 9]]],
    rods: [[[160, 132], [160, 186]]], marker: knee,
  };
});

add(['cable-fly', 'ext-cable-crossover'], ['双臂向胸前合拢', '控制打开'], t => {
  const shoulder: Point = [160, 57], hip: Point = [160, 105];
  const hand: Point = [231 - 65 * t, 78 + 10 * t];
  const elbow: Point = [211 - 30 * t, 69 + 10 * t];
  return {
    front: true, shoulder, hip, leg: [[181, 147], [187, 183]], arm: [elbow, hand],
    cable: [[254, 54], hand], extraCables: [[[66, 54], [320 - hand[0], hand[1]]]],
    rods: [[[254, 37], [254, 185]], [[66, 37], [66, 185]]],
  };
});

function dip(t: number, chest: boolean): Pose {
  const hand: Point = [162, 100], shoulder: Point = [157 + t * (chest ? 19 : 8), 47 + 37 * t];
  const hip = around(shoulder, 48, 90 + (chest ? 18 : 5) * t);
  return {
    hip, shoulder, headTilt: t * (chest ? 18 : 5), leg: [[hip[0] + 10, hip[1] + 26], [hip[0] - 14, hip[1] + 38]],
    arm: [joint(shoulder, hand, 1, 28), hand],
    rods: [[[123, 100], [199, 100]], [[126, 103], [126, 186]], [[192, 103], [192, 186]]],
    marker: shoulder,
  };
}
add(['dip', 'ext-dips-chest-version'], ['屈肘下放', '推起身体'], t => dip(t, true));
add(['ext-dips-triceps-version'], ['贴身屈肘', '伸肘推起'], t => dip(t, false));

function shrug(t: number, load: Gear): Pose {
  const shoulder: Point = [148, 57 - t * 10];
  return { ...standing, shoulder, arm: [[153, shoulder[1] + 31], [155, shoulder[1] + 60]], load, marker: shoulder };
}
add(['shrug'], ['肩向上提起', '缓缓沉肩'], t => shrug(t, 'dumbbell'));
add(['ext-barbell-shrug'], ['肩向上提起', '缓缓沉肩'], t => shrug(t, 'plate'));

add(['cable-lateral'], ['向一侧抬臂', '控制回到身侧'], t => {
  const shoulder: Point = [160, 55], elbow = around([177, 55], 29, 76 - 76 * t);
  const hand = around(elbow, 26, 69 - 69 * t);
  return {
    front: true, shoulder, hip: [160, 104], leg: [[175, 144], [183, 181]],
    arm: [elbow, hand], farArm: [[137, 84], [134, 112]], cable: [[83, 162], hand],
    rods: [[[81, 131], [81, 187]], [[65, 187], [95, 187]]],
  };
});

add(['rear-delt-fly', 'ext-reverse-flyes'], ['向外展开双臂', '控制回落'], t => {
  const wing = Math.sin(t * Math.PI / 2), drift = Math.cos(t * Math.PI / 2);
  const shoulder: Point = [175, 82], hip: Point = [132, 110];
  const elbow: Point = [183 + 20 * wing, 111 - 32 * wing];
  const hand: Point = [188 + 38 * wing, 119 + 22 * drift - 37 * wing];
  const farArm: Line = [[172 - 30 * wing, 106 - 36 * wing], [176 - 52 * wing, 114 + 14 * drift - 50 * wing]];
  return {
    hip, shoulder, headTilt: 54, leg: [[149, 143], [145, 181]], arm: [elbow, hand], farArm, load: 'pair',
  };
});

add(['hammer-curl', 'ext-hammer-curls'], ['保持中立握法弯举', '控制下放'], t => ({
  ...curl(t, 'dumbbell'), grip: 76 - 137 * t,
}));

add(['skull-crusher'], ['固定上臂屈肘', '伸肘抬起'], t => {
  const shoulder: Point = [111, 122], elbow: Point = [104, 90];
  return {
    shoulder, hip: [164, 122], headTilt: -90, arm: [elbow, around(elbow, 32, -90 - 98 * t)], load: 'plate',
    leg: [[197, 143], [201, 181]], bench: [[[78, 138], [183, 138]]],
    rods: [[[94, 142], [94, 187]], [[168, 142], [168, 187]]],
  };
});

add(['overhead-triceps', 'ext-standing-dumbbell-triceps-extension'], ['固定上臂屈肘', '伸肘上举'], t => {
  const elbow: Point = [150, 36], hand = around(elbow, 25, -82 - 146 * t);
  return {
    ...standing, arm: [elbow, hand], farArm: [[145, 38], hand],
    load: 'dumbbell', grip: 90 - 146 * t,
  };
});

add(['cable-crunch', 'ext-cable-crunch'], ['卷起上身', '缓慢伸展'], t => {
  const hip: Point = [133 - 4 * t, 140], knee: Point = [154, 179], shoulder = around(hip, 50, -67 + 63 * t);
  const hand: Point = [shoulder[0] + 9, shoulder[1] - 12 + 22 * t];
  return {
    hip, shoulder, headTilt: 16 + t * 64, leg: [knee, [117, 181]], shoeTilt: 32,
    arm: [[shoulder[0] + 23, shoulder[1] + 17], hand], cable: [[246, 46], hand],
    rods: [[[248, 35], [248, 187]]], marker: shoulder,
  };
});

add(['incline-walk'], ['前脚落地', '交替迈步'], fraction => {
  const u = (fraction % 1 + 1) % 1;
  const ankleAt = (v: number): Point => {
    const a = 2 * Math.PI * v, x = 159 - 25 * Math.cos(a);
    const ground = 176 - (x - 159) * .17;
    return [x, ground - 19 * Math.max(0, Math.sin(a)) ** 2];
  };
  const ankle = ankleAt(u), rear = ankleAt(u + .5);
  const hip: Point = [154, 112 - 2 * Math.cos(4 * Math.PI * u)], shoulder = around(hip, 51, -80);
  const armAt = (v: number): Line => {
    const elbow = around(shoulder, 28, 90 + 23 * Math.cos(2 * Math.PI * v));
    return [elbow, around(elbow, 25, 16 + 36 * Math.cos(2 * Math.PI * v))];
  };
  return {
    hip, shoulder, leg: [joint(hip, ankle, -1, 37), ankle], farLeg: [joint(hip, rear, -1, 37), rear],
    arm: armAt(u + .5), farArm: armAt(u), shoeTilt: -10,
    rods: [[[95, 188], [224, 165]], [[224, 165], [243, 86]], [[224, 86], [256, 86]]], marker: ankle,
  };
}, true);

add(['rower', 'ext-rowing-stationary'], ['蹬踏板、再拉手柄', '先伸臂、再屈膝回位'], t => {
  // Sequential drive: leg extension precedes the arm pull; recovery runs in reverse.
  const ease = (u: number) => u * u * (3 - 2 * u);
  const legDrive = ease(Math.min(t / .65, 1));
  const pull = ease(Math.max(0, (t - .54) / .46));
  const hip: Point = [152 - 46 * legDrive, 137], shoulder = around(hip, 49, -68 - 34 * pull);
  const hand: Point = [shoulder[0] + 57 - 34 * pull, shoulder[1] + 6 + 17 * pull];
  const arm: Line = [joint(shoulder, hand, 1, 29), hand];
  const foot: Point = [221, 158];
  return {
    hip, shoulder, leg: [joint(hip, foot, -1, 59), foot], shoeTilt: -46,
    arm, farArm: [[arm[0][0] + 4, arm[0][1] - 3], hand], cable: [hand, [252, 106]], load: 'handle',
    bench: [[[hip[0] - 13, 148], [hip[0] + 13, 148]], [[218, 142], [233, 163]]],
    rods: [[[76, 158], [229, 158]], [[86, 159], [86, 183]], [[240, 158], [250, 106]]], marker: hip,
  };
});
