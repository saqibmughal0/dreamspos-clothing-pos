import { Router } from "express";
import multer from "multer";
import { UserRole } from "@dreamspos/shared";
import { userController } from "./user.controller";
import { authenticate, requireRoles } from "../../middleware/auth";
import { BadRequestError } from "../../utils/errors";

export const userRouter = Router();

const storage = multer.memoryStorage();

const upload = multer({
  storage,
  limits: {
    fileSize: 2 * 1024 * 1024 // 2MB limit
  },
  fileFilter: (_req, file, cb) => {
    const allowedMimes = ["image/jpeg", "image/png", "image/webp", "image/jpg"];
    if (allowedMimes.includes(file.mimetype.toLowerCase())) {
      cb(null, true);
    } else {
      cb(new BadRequestError("Invalid file type. Only JPEG, PNG, and WebP images are accepted."));
    }
  }
});

// All user profile endpoints require authentication
userRouter.use(authenticate);

userRouter.get("/me", userController.getMe.bind(userController));
userRouter.put("/me", userController.updateMe.bind(userController));
userRouter.post("/me/avatar", upload.single("avatar"), userController.uploadAvatar.bind(userController));
userRouter.delete("/me/avatar", userController.removeAvatar.bind(userController));

// Email change verification routes
userRouter.post("/me/email-change/request", userController.requestEmailChange.bind(userController));
userRouter.post("/me/email-change/verify", userController.verifyEmailChange.bind(userController));

// Google account linking / unlinking
userRouter.post("/me/google/link", userController.linkGoogle.bind(userController));
userRouter.post("/me/google/unlink", userController.unlinkGoogle.bind(userController));

// Delete Account Request submission (any authenticated user for their own account)
userRouter.post("/delete-requests", userController.createDeleteRequest.bind(userController));

// ── SUPER_ADMIN ONLY: User Management, Roles & Permissions, Delete Account Request Review ──
const superAdminOnly = requireRoles([UserRole.SUPER_ADMIN]);

userRouter.get("/roles/matrix", superAdminOnly, userController.getRolesMatrix.bind(userController));
userRouter.get("/delete-requests", superAdminOnly, userController.listDeleteRequests.bind(userController));
userRouter.patch("/delete-requests/:id", superAdminOnly, userController.reviewDeleteRequest.bind(userController));

userRouter.get("/", superAdminOnly, userController.listUsers.bind(userController));
userRouter.post("/", superAdminOnly, upload.single("avatar"), userController.createUser.bind(userController));
userRouter.get("/:id", superAdminOnly, userController.getUserById.bind(userController));
userRouter.put("/:id", superAdminOnly, upload.single("avatar"), userController.updateUser.bind(userController));
userRouter.delete("/:id", superAdminOnly, userController.deactivateUser.bind(userController));
