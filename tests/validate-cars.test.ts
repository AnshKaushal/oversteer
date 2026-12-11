import { CARS } from "../src/mainview/data/cars"
import { validateAll } from "../src/mainview/data/validate"
import { createRecorder, registerSuite } from "./lib/harness"

const recorder = createRecorder()
const errs = validateAll(CARS)
if (errs.length === 0) {
  recorder.check(`all ${CARS.length} cars valid`, true)
} else {
  for (const e of errs) recorder.check(e, false, e)
}
registerSuite("validate-cars", recorder.results)
