"use client";

import CloudOffOutlinedIcon from "@mui/icons-material/CloudOffOutlined";
import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Typography,
} from "@mui/material";
import { useTranslations } from "next-intl";
import type { FC } from "react";

interface DriveConflictDialogProps {
  open: boolean;
  title?: string;
  onOverwrite: () => void;
  onCancel: () => void;
}

export const DriveConflictDialog: FC<Readonly<DriveConflictDialogProps>> = ({
  open,
  title,
  onOverwrite,
  onCancel,
}) => {
  const t = useTranslations("Common");

  return (
    <Dialog open={open} onClose={onCancel} fullWidth maxWidth="xs">
      <DialogTitle sx={{ fontSize: "0.95rem" }}>
        <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
          <CloudOffOutlinedIcon sx={{ fontSize: 20, color: "warning.main" }} />
          {title ?? t("driveConflictTitle")}
        </Box>
      </DialogTitle>
      <DialogContent>
        <Typography variant="body2" sx={{ color: "text.secondary" }}>
          {t("driveConflictBody")}
        </Typography>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button
          onClick={onCancel}
          aria-label={t("cancel")}
          sx={{ textTransform: "none" }}
        >
          {t("cancel")}
        </Button>
        <Button
          onClick={onOverwrite}
          variant="contained"
          color="warning"
          aria-label={t("driveConflictOverwrite")}
          sx={{ textTransform: "none" }}
        >
          {t("driveConflictOverwrite")}
        </Button>
      </DialogActions>
    </Dialog>
  );
};
