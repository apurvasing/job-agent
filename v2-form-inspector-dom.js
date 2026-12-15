'use strict';

// The same serializable DOM inspector is used by the V1/V2 workers. Its
// default mode is read-only and returns presence flags instead of values.
const {inspectLinkedInModalDocument}=require('./linkedin-easy-apply-shared');
module.exports={inspectEasyApplyDialog:inspectLinkedInModalDocument};
