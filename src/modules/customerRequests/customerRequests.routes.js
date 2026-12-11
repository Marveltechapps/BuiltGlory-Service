import { Router } from "express";
import { controller } from "./customerRequests.controller.js";
import { authenticate, requireAnyPermission } from "../../middleware/auth.js";
import { validateZod } from "../../middleware/validateZod.js";
import { adminCancelSchema, adminCreateSchema, adminListSchema, adminReviewSchema, customerListSchema, customerSubmitSchema } from "./customerRequests.schemas.js";

const READ = ["sales.read", "acquisitions.read", "enquiries.read"];
const WRITE = ["sales.write", "acquisitions.write", "enquiries.write"];
const router = Router();

router.get("/admin/customer-requests", authenticate("admin"), requireAnyPermission(READ), validateZod(adminListSchema), controller.getAdminCustomerRequests);
router.post("/admin/customer-requests", authenticate("admin"), requireAnyPermission(WRITE), validateZod(adminCreateSchema), controller.createAdminCustomerRequest);
router.patch("/admin/customer-requests/:requestId/review", authenticate("admin"), requireAnyPermission(WRITE), validateZod(adminReviewSchema), controller.reviewAdminCustomerRequest);
router.patch("/admin/customer-requests/:requestId/cancel", authenticate("admin"), requireAnyPermission(WRITE), validateZod(adminCancelSchema), controller.cancelAdminCustomerRequest);

router.get("/me/customer-requests", authenticate("customer"), validateZod(customerListSchema), controller.getMeCustomerRequests);
router.post("/me/customer-requests/:requestId/submit", authenticate("customer"), validateZod(customerSubmitSchema), controller.submitMeCustomerRequest);

export default router;
