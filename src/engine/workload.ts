import type { Language } from "../../shared/language";
import { sizeOwner, type Amount, type Facts } from "./facts";
import type { Limits } from "./limits";
import type { Node } from "./parser";
import { all, BLOCKS, callOf, field, FUNCTIONS, functionOf, LOOPS, mentions, previousStatement, sidesOf, unwrap } from "./syntax";

/**
 * Estimates how many steps the loops take on the largest input.
 * The answer is a range. "low" is what the largest input surely needs, and 0 if that isn't known.
 * "high" is what it can need at most, and Infinity if that isn't known.
 */
/** A limit that a loop depends on. */
export interface Base {
  name: string;
  max: number;
  isSize: boolean;
}

export interface Steps {
  low: number;
  high: number;
  /** One for each loop that depends on a limit, from the outside in. */
  bases: Base[];
  /** The outermost loop that isn't just a loop over test cases. */
  outermost?: Node;
  loops: number;
}

/**
 * Steps per second. Real programs lie between the two numbers, depending on what a step does.
 * Measured: a simple C++ or Java loop does 1.6 to 2.8 billion, a DP table 0.4 billion, a map 10 million.
 * CPython does 16 million. PyPy is much faster, so Python's upper number leaves room for it.
 */
const SPEED: Record<Language, { safe: number; best: number }> = {
  cpp: { safe: 1e8, best: 4e9 },
  java: { safe: 5e7, best: 4e9 },
  python: { safe: 5e6, best: 2e8 },
};

/** A value that was read or measured, and not worked out from something else. */
const INPUT = /input|next|parse|read|stoi|stoll|atoi|\bint\(|\.size\(|\.length|\blen\(/;

export class Workload {
  /** For each outermost loop, the most work that any loop inside it does. */
  private byLoop = new Map<number, Steps>();
  private calls = new Map<string, Node[]>();
  /** How often each function runs. Infinity while it is worked out, so a function that calls itself has no limit. */
  private runs = new Map<number, number>();

  constructor(
    root: Node,
    private facts: Facts,
    readonly limits: Limits,
  ) {
    for (const call of all(root, "call_expression", "method_invocation", "call")) {
      const name = callOf(call)!.name;
      const known = this.calls.get(name);
      if (known) known.push(call);
      else this.calls.set(name, [call]);
    }
    for (const loop of all(root, ...LOOPS)) {
      const steps = this.of(loop.childForFieldName("body"));
      if (!steps?.outermost) continue;
      const known = this.byLoop.get(steps.outermost.id);
      const isLarger = !known || steps.low > known.low || (steps.low === known.low && steps.loops > known.loops);
      this.byLoop.set(steps.outermost.id, { ...(isLarger ? steps : known), high: Math.max(steps.high, known?.high ?? 0) });
    }
  }

  /** The work of a loop and all loops in it. Only for an outermost loop. */
  ofLoop(loop: Node): Steps | undefined {
    return this.byLoop.get(loop.id);
  }

  /** True if so many steps surely fit the time limit. */
  fits(steps: number): boolean {
    return steps <= SPEED[this.facts.language].safe * this.limits.seconds;
  }

  /** True if so many steps are too many, even for a very simple loop. */
  isTooMuch(steps: number): boolean {
    return steps > SPEED[this.facts.language].best * this.limits.seconds;
  }

  /** The largest limit, as a guess for a list whose length isn't known. */
  get largestSize(): number {
    return Math.max(...this.limits.values.values(), ...this.limits.sizes.values());
  }

  /** How often a node runs, over all loops and calls around it. */
  of(node: Node | null): Steps | undefined {
    if (!node) return;
    const steps: Steps = { low: 1, high: 1, bases: [], loops: 0 };
    let child = node;
    for (let parent = node.parent; parent; child = parent, parent = parent.parent) {
      if (/^(if_|else|elif|switch|case_|conditional|ternary|catch|except)/.test(parent.type)) steps.low = 0;
      if (BLOCKS.has(parent.type) && this.isCutShort(child, steps.bases)) steps.low = 0;
      if (LOOPS.has(parent.type) && isRepeated(parent, child)) this.addLoop(steps, parent);
      if (!FUNCTIONS.has(parent.type)) continue;
      steps.high *= Math.min(this.callsOf(parent), this.testsBySum(steps.bases));
      return steps;
    }
    return steps;
  }

  private addLoop(steps: Steps, loop: Node): void {
    const body = loop.childForFieldName("body")!;
    const passes = this.passesOf(loop);
    // A loop that reads n again on each pass goes through test cases. Most of them have to be small.
    if (steps.bases.some(({ name }) => this.facts.isWritten(name, body))) {
      steps.high *= Math.min(passes?.count ?? Infinity, this.testsBySum(steps.bases));
      return;
    }
    if (leavesEarly(loop, steps.loops > 0)) steps.low = 0;
    steps.low *= passes?.count ?? 1;
    steps.high *= passes?.count ?? Infinity;
    if (passes?.base) steps.bases.unshift(passes.base);
    if (passes || !steps.outermost) steps.outermost = loop;
    steps.loops++;
  }

  /** How many of the largest test cases fit into "sum of n". */
  private testsBySum(bases: Base[]): number {
    const counts = bases.flatMap(({ name, max }) => {
      const sum = this.limits.sums.get(name);
      return sum === undefined ? [] : [Math.max(1, sum / max)];
    });
    return Math.min(Infinity, ...counts);
  }

  /** How often a function runs. A function that nothing calls is the program's start, or a solution on LeetCode. */
  private callsOf(fn: Node): number {
    const name = nameOf(fn);
    if (!name) return Infinity;
    const known = this.runs.get(fn.id);
    if (known !== undefined) return known;
    this.runs.set(fn.id, Infinity);
    const calls = this.calls.get(name)?.map((call) => this.of(call)!.high);
    const runs = calls ? calls.reduce((a, b) => a + b) : 1;
    this.runs.set(fn.id, runs);
    return runs;
  }

  // --- One loop ---

  private passesOf(loop: Node): { count: number; base?: Base } | undefined {
    const list = listOf(loop);
    if (list) {
      const count = this.sizeOf(list, loop);
      return count === undefined ? undefined : { count, base: { name: list, max: count, isSize: true } };
    }
    const tests = /^\(?(\w+)--(\s*>\s*0)?\)?$/.exec(field(loop, "condition"))?.[1];
    if (tests && loop.type === "while_statement") {
      const count = this.limits.values.get(tests);
      return count === undefined ? undefined : { count, base: { name: tests, max: count, isSize: false } };
    }
    const name = counterOf(loop);
    const body = loop.childForFieldName("body")!;
    const range = name ? this.facts.rangeOf(name, body) : undefined;
    if (range?.loop.id !== loop.id || !range.first || !range.last) return;
    const amounts = [range.first, range.last];
    if (amounts.some(({ base }) => base && this.facts.isWritten(base.replace("size of ", ""), body))) return;

    // The start or the end can depend on an outer loop, as in j = i + 1. Then the passes shrink from many to few.
    const spans = this.spanOf(range.first, range.last, loop);
    if (!spans) return;
    const most = Math.max(...spans);
    const isShrinking = Math.min(...spans) < most * 0.9;
    const count = isShrinking ? most / (this.dependsOn(amounts, loop) + 1) : most;
    const base = amounts.map((amount) => this.originOf(amount, loop)).find((origin) => origin !== undefined);
    return { count: Math.max(0, count), ...(base && { base }) };
  }

  /** The passes at the smallest and the largest value of the outer loop's variable. */
  private spanOf(first: Amount, last: Amount, loop: Node): number[] | undefined {
    const [starts, ends] = [this.valuesOf(first, loop), this.valuesOf(last, loop)];
    return starts && ends && starts.map((start, i) => Math.abs(ends[i]! - start) + 1);
  }

  /** What an amount can be, as the smallest and largest value. */
  private valuesOf({ base, offset }: Amount, at: Node): [number, number] | undefined {
    if (!base) return [offset, offset];
    const outer = this.outerRange(base, at);
    if (outer) {
      const [first, last] = [this.valuesOf(outer.first, outer.loop), this.valuesOf(outer.last, outer.loop)];
      return first && last && [Math.min(first[0], last[0]) + offset, Math.max(first[1], last[1]) + offset];
    }
    const value = this.valueOf(base, at);
    return value === undefined ? undefined : [value + offset, value + offset];
  }

  private outerRange(name: string, at: Node) {
    const range = at.parent && this.facts.rangeOf(name, at.parent);
    return range && range.first && range.last ? { loop: range.loop, first: range.first, last: range.last } : undefined;
  }

  /** How many outer loops the amounts depend on, one through the other: 2 for k in i < j < k. */
  private dependsOn(amounts: Amount[], at: Node): number {
    const depths = amounts.map(({ base }) => {
      const outer = base ? this.outerRange(base, at) : undefined;
      return outer ? 1 + this.dependsOn([outer.first, outer.last], outer.loop) : 0;
    });
    return Math.max(...depths);
  }

  /** The limit behind an amount: n for n - 1, and for i in a loop up to n. */
  private originOf({ base }: Amount, at: Node): Base | undefined {
    if (!base) return;
    const outer = this.outerRange(base, at);
    if (!outer) return { name: base.replace("size of ", ""), max: this.valueOf(base, at) ?? 0, isSize: base.startsWith("size of ") };
    return this.originOf(outer.first, outer.loop) ?? this.originOf(outer.last, outer.loop);
  }

  // --- Limits of names ---

  private valueOf(base: string, at: Node): number | undefined {
    if (base.startsWith("size of ")) return this.sizeOf(base.slice(8), at);
    if (!this.isGiven(base, at)) return;
    const owner = this.facts.lastValue(base, at);
    const list = owner ? sizeOwner(owner) : undefined;
    return this.limits.values.get(base) ?? (list ? this.limits.sizes.get(list) : undefined);
  }

  private sizeOf(list: string, at: Node): number | undefined {
    if (!this.isSameInCalls(list, at)) return;
    const known = this.limits.sizes.get(list);
    if (known !== undefined) return known;
    // vector<int> a(n) and new int[n], if nothing changes the length later
    const text = functionOf(at).text;
    const changes = new RegExp(`\\b${list}\\.(push|pop|insert|erase|resize|assign|clear|emplace)|\\b${list}\\s*=[^=]`);
    const created = new RegExp(`>\\s*${list}\\s*\\(\\s*(\\w+)\\s*[,)]|\\b${list}\\s*=\\s*new \\w+\\[(\\w+)\\]`).exec(text);
    const isChanged = changes.test(created ? text.slice(created.index + created[0].length) : text);
    const name = created?.[1] ?? created?.[2];
    return name && !isChanged && this.isGiven(name, at) ? this.limits.values.get(name) : undefined;
  }

  /** True if the variable still holds what the input gave, so the comment is about it. */
  private isGiven(name: string, at: Node): boolean {
    const text = functionOf(at).text;
    if (new RegExp(`(?<![\\w.])${name}\\s*([-+*/%&|^]|<<|>>|//)=|\\+\\+${name}\\b|--${name}\\b|(?<![\\w.])${name}(\\+\\+|--)`).test(text)) return false;
    const stores = [...text.matchAll(new RegExp(`(?<![\\w.])${name}\\s*=(?!=)([^;\\n]*)`, "g"))];
    return stores.every(([, value]) => INPUT.test(value!)) && this.isSameInCalls(name, at);
  }

  /** A helper's n is the problem's n only if every call passes n. */
  private isSameInCalls(name: string, at: Node): boolean {
    const fn = functionOf(at);
    const parameters = fn.childForFieldName("parameters") ?? fn.childForFieldName("declarator")?.childForFieldName("parameters");
    const fnName = nameOf(fn);
    if (!fnName || !mentions(parameters, name)) return true;
    return (this.calls.get(fnName) ?? []).every((call) => callOf(call)!.args.some((arg) => arg.text === name || sizeOwner(arg) !== undefined));
  }

  /** True if an earlier line can leave the block for a large input, as in "if (n > 5000) return;". */
  private isCutShort(node: Node, bases: Base[]): boolean {
    for (let before = previousStatement(node); before; before = previousStatement(before)) {
      if (before.type !== "if_statement" || !/\b(return|continue|break|exit)\b/.test(before.text)) continue;
      const condition = before.childForFieldName("condition");
      if (!/^[^<>!]*==[^<>!]*$/.test(condition?.text ?? "") && bases.some(({ name }) => mentions(condition, name))) return true;
    }
    return false;
  }
}

/** The list in "for (int x : a)" and "for x in a". */
function listOf(loop: Node): string | undefined {
  const isEach = loop.type === "for_range_loop" || loop.type === "enhanced_for_statement" || !!loop.childForFieldName("left");
  if (!isEach) return;
  const list = loop.childForFieldName("right") ?? loop.childForFieldName("value");
  return list?.type === "identifier" ? list.text : undefined;
}

function counterOf(loop: Node): string | undefined {
  if (loop.type !== "for_statement") return;
  const condition = unwrap(loop.childForFieldName("condition"));
  return field(loop, "left") || (condition ? sidesOf(condition)?.[0].text : undefined);
}

/** True for the parts of a loop that run on every pass. */
function isRepeated(loop: Node, child: Node): boolean {
  return ["body", "condition", "update"].some((name) => loop.childForFieldName(name)?.id === child.id);
}

/** True if a loop can stop early or skip its inner loop. A return is fine, because the worst case never gets there. */
function leavesEarly(loop: Node, hasInnerLoop: boolean): boolean {
  const jumps = all(loop, "break_statement", "goto_statement", ...(hasInnerLoop ? ["continue_statement"] : []));
  return jumps.some((jump) => {
    let parent = jump.parent;
    while (parent && !LOOPS.has(parent.type) && !(jump.type === "break_statement" && parent.type.startsWith("switch"))) parent = parent.parent;
    return parent?.id === loop.id || jump.type === "goto_statement";
  });
}

function nameOf(fn: Node): string | undefined {
  const name = field(fn, "name") || fn.childForFieldName("declarator")?.childForFieldName("declarator")?.text;
  return name?.split("::").at(-1);
}
