import type { Language } from "../../../shared/language";
import type { Rule } from "../rule";
import { arrayRules } from "./arrays";
import { cppRules } from "./cpp";
import { containerRules } from "./containers";
import { flowRules } from "./flow";
import { GOOD_RULES } from "./good";
import { javaRules } from "./java";
import { limitRules } from "./limits";
import { loopRules } from "./loops";
import { nameRules } from "./names";
import { pairRules } from "./pairs";
import { numberRules } from "./numbers";
import { pythonRules } from "./python";
import { scopeRules } from "./scope";

/** Every rule for each language. Rules that find problems must stay quiet on correct code. */

const shared = [...numberRules, ...arrayRules, ...containerRules, ...loopRules, ...pairRules, ...limitRules, ...flowRules];

export const RULES: Record<Language, Rule[]> = {
  cpp: [...shared, ...scopeRules, ...nameRules.cpp, ...cppRules, ...GOOD_RULES.cpp],
  java: [...shared, ...scopeRules, ...nameRules.java, ...javaRules, ...GOOD_RULES.java],
  python: [...shared, ...nameRules.python, ...pythonRules, ...GOOD_RULES.python],
};
