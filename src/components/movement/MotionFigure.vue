<script setup lang="ts">
import { computed } from 'vue';
import { around, type Line, type Point, type Pose } from './poses';

const props = defineProps<{ pose: Pose; name: string; track: string; inline?: boolean }>();
const p = computed(() => props.pose);
function direction(from: Point, to: Point): number {
  return Math.atan2(to[1] - from[1], to[0] - from[0]) * 180 / Math.PI;
}
function place(point: Point, angle = 0): string {
  return 'translate(' + point.join(' ') + ') rotate(' + angle + ')';
}
function limb(a: Point, b: Point, start: number, end: number): string {
  const dir = direction(a, b);
  const side = (point: Point, w: number, sign: number) => around(point, w, dir + 90 * sign).join(' ');
  return 'M' + side(a, start, 1) + 'L' + side(b, end, 1) + 'A' + end + ' ' + end +
    ' 0 0 0 ' + side(b, end, -1) + 'L' + side(a, start, -1) + 'A' + start + ' ' + start +
    ' 0 0 0 ' + side(a, start, 1) + 'Z';
}
const angle = computed(() => p.value.headTilt ?? 0);
const head = computed(() => around(p.value.shoulder, 19, angle.value - 90));
const body = computed(() => {
  const { hip, shoulder, front } = p.value;
  const length = Math.hypot(hip[0] - shoulder[0], hip[1] - shoulder[1]);
  return place(hip, direction(hip, shoulder) + 90) + ' scale(' + (front ? 1.55 : 1) + ' ' + length / 52 + ')';
});

const limbs = computed(() => {
  const { front, farLeg, farArm, leg, arm, hip, shoulder } = p.value;
  const far = (pt: Point): Point => front ? [320 - pt[0], pt[1]] : [pt[0] + 7, pt[1] - 4];
  const reflect = ([a, b]: Line): Line => [far(a), far(b)];
  return [true, false].map(back => {
    const [knee, ankle] = back ? farLeg ?? reflect(leg) : leg;
    const [elbow, wrist] = back ? farArm ?? reflect(arm) : arm;
    const side = back ? -1 : 1;
    const upper: Point = front ? [hip[0] + side * 8, hip[1]] : hip;
    const start: Point = front ? [shoulder[0] + side * 17, shoulder[1]] : shoulder;
    return {
      back, knee, ankle, elbow, wrist, upper, start,
      shorts: limb(upper, around(upper, 20, direction(upper, knee)), 11, 9),
      skin: back && !front ? '#b97857' : '#f4bc8a', shoe: back && !front ? '#a7b0ac' : '#f4f7e9',
    };
  });
});
const hand = computed(() => p.value.arm[1]);
</script>

<template>
  <svg :viewBox="inline ? '35 0 250 200' : '0 0 320 208'" role="img" :aria-label="name + ' 动作轨迹示意'" stroke-linecap="round" stroke-linejoin="round">
    <path d="M20 189H300" stroke="#889e86" opacity=".35"/>
    <ellipse cx="160" cy="190" rx="106" ry="5" fill="#080d0a" opacity=".45"/>
    <path v-for="([a, b], i) in p.rods" :key="'rod'+i" :d="'M'+a+'L'+b" stroke="#85958e" stroke-width="5"/>
    <g v-for="([a, b], i) in p.bench" :key="'bench'+i">
      <path :d="'M'+a+'L'+b" stroke="#637579" stroke-width="12"/>
      <path :d="'M'+a+'L'+b" stroke="#9caba7" stroke-width="3" transform="translate(0 -4)"/>
    </g>
    <path v-if="p.cable" :d="'M'+p.cable[0]+'L'+p.cable[1]" stroke="#c4d4ce" stroke-width="2"/>
    <path v-for="([from, to], i) in p.extraCables" :key="'extraCable' + i" :d="'M' + from + 'L' + to" stroke="#c4d4ce" stroke-width="2"/>
    <polyline v-if="track" :points="track" fill="none" stroke="#d2f961" stroke-width="2" stroke-dasharray="2 5"/>
    <g v-for="part in limbs" :key="Number(part.back)">
      <!-- 远侧肢体、躯干、近侧肢体依次分层。 -->
      <template v-if="!part.back">
        <path :d="limb(p.shoulder,head,6,5)" fill="#c98865"/>
        <g :transform="body">
          <path d="M-10 2 Q-7 -13 -13 -39 Q-17 -56 -4 -58 L5 -58 Q16 -57 13 -37 L10 0Z" fill="#cdf44d"/>
          <path d="M-10 1 Q-8 -17 -13 -39 L-9 -47 Q-6 -19 7 -11 L10 0Z" fill="#8bae38"/>
          <path d="M-10 -5 L10 -5 L10 6 L-10 6Z" fill="#293946"/>
          <path d="M-11 -7 L10 -7" stroke="#506075" stroke-width="3"/>
          <path v-if="p.front" d="M-6 -57 Q0 -47 6 -57" fill="#c98865"/>
          <path d="M3 -39 l3 -4 h3 l-3 4Z" fill="#354425"/>
        </g>
        <g :transform="place(head, angle)">
          <path d="M-9 0 Q-11 -13 0 -13 Q10 -13 10 -2 L11 2 L9 3 Q9 11 4 11 Q-3 11 -8 4Z" fill="#f4bc8a"/>
          <path d="M-9 4 Q-15 -13 -4 -14 Q5 -17 11 -12 L10 -7 L6 -6 Q1 -9 -4 -5 L-5 1Z" fill="#192224" stroke="#859690" stroke-width=".8"/>
          <circle v-if="!p.front" cx="-5" cy="1" r="2.7" fill="#d5916a"/>
          <path d="M5 -1h1" stroke="#372923" stroke-width="1.7"/>
          <path v-if="p.front" d="M-5 -1h1" stroke="#372923" stroke-width="1.7"/>
        </g>
      </template>
      <path :d="limb(part.upper,part.knee,9,6)" :fill="part.skin"/>
      <path :d="limb(part.knee,part.ankle,6,4)" :fill="part.skin"/>
      <path :d="part.shorts" :fill="part.back && !p.front ? '#293946' : '#42576d'"/>
      <path :d="limb(around(part.ankle,12,direction(part.ankle,part.knee)),part.ankle,4.8,4)" :fill="part.shoe"/>
      <g :transform="place(part.ankle,p.shoeTilt) + (part.back && p.front ? ' scale(-1 1)' : '')">
        <path d="M-6 -2 L3 -3 Q7 1 14 2 Q19 3 18 7 L-6 7Z" :fill="part.shoe"/>
        <path d="M-6 7H18" stroke="#a2bf4a" stroke-width="2"/>
        <path d="M2 0L5 3 M6 1L8 3" stroke="#4d6057" stroke-width="1.5"/>
      </g>
      <path :d="limb(part.start,part.elbow,7,5)" :fill="part.skin" stroke="#4d3929" stroke-width=".5"/>
      <path :d="limb(part.elbow,part.wrist,5,3.6)" :fill="part.skin"/>
      <circle :cx="part.wrist[0]" :cy="part.wrist[1]" r="5" :fill="part.skin"/>
      <path :d="limb(part.start,around(part.start,8,direction(part.start,part.elbow)),8,7.6)" fill="#a0c834"/>
      <g v-if="p.load === 'pair'" :transform="place(part.wrist)">
        <path d="M-10 0H10" stroke="#cbd4d5" stroke-width="3"/>
        <path d="M-8 -6V6 M8 -6V6" stroke="#a5bcc0" stroke-width="5.5"/>
        <path d="M-8 -4V4 M8 -4V4" stroke="#334950" stroke-width="3"/>
      </g>
    </g>
    <g v-if="p.breath !== undefined" :transform="place(p.shoulder)">
      <circle :r="14 + 10 * p.breath" fill="none" stroke="#d5ff5f" stroke-width="1.6" :opacity="1 - .55 * p.breath"/>
    </g>
    <g v-if="p.load === 'bar' || (p.front && p.load === 'handle')" :transform="'translate(0 '+hand[1]+')'">
      <path d="M91 0H229" stroke="#dae1e1" stroke-width="4"/>
      <g v-if="p.load === 'bar'">
        <path d="M100 -11V11 M220 -11V11" stroke="#b0c3c7" stroke-width="8"/>
        <path d="M106 -13V13 M214 -13V13" stroke="#536c70" stroke-width="6"/>
      </g>
    </g>
    <g v-if="p.load && p.load !== 'pair' && p.load !== 'bar' && !p.front" :transform="place(hand, p.grip)">
      <g v-if="p.grip !== undefined && p.load === 'dumbbell'">
        <path d="M-11 0H11" stroke="#cbd4d5" stroke-width="3"/>
        <path d="M-9 -7V7 M9 -7V7" stroke="#9aafb2" stroke-width="6"/>
      </g>
      <template v-else>
      <circle :r="p.load === 'plate' || p.load === 'wheel' ? 15 : p.load === 'dumbbell' ? 9 : 5"
        fill="#203135" stroke="#a4bcc2" stroke-width="2.3"/>
      <path v-if="p.load === 'plate'" d="M-10 0A10 10 0 0 1 0 -10 M10 0A10 10 0 0 1 0 10" stroke="#627c83" fill="none" stroke-width="2"/>
      <circle r="3" fill="#e2f2ed"/>
      </template>
    </g>
  </svg>
</template>
