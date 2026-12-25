import { simulate } from "../src/telemetry/simulation";
const result = simulate();
console.log(JSON.stringify(result, null, 2));
if (result.linked !== 1000 || result.delivered !== 1000 || result.passed !== 100) process.exitCode = 1;
