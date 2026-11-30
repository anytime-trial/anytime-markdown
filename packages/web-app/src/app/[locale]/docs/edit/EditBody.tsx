'use client';

import DeleteIcon from '@mui/icons-material/Delete';
import SaveIcon from '@mui/icons-material/Save';
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Container,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  IconButton,
  List,
  ListItem,
  ListItemButton,
  ListItemText,
  Snackbar,
  TextField,
  Typography,
} from '@mui/material';

import LandingHeader from '../../components/LandingHeader';
import CategoryAreaPanel from './CardAreaPanel';
import FileListPanel from './FileListPanel';
import { useLayoutEditor } from './useLayoutEditor';

export default function EditBody() {
  const editor = useLayoutEditor();
  const {
    t,
    tCommon,
    files,
    categories,
    siteDescription,
    setSiteDescription,
    loading,
    uploading,
    snackbar,
    setSnackbar,
    editCategory,
    setEditCategory,
    editItems,
    editFormRef,
    deleteTarget,
    setDeleteTarget,
    fileInputRef,
    singleFileInputRef,
    uploadFolders,
    fileUploadFiles,
    fileOverwriteConfirm,
    sensors,
    activeCategory,
    handleUpload,
    handleFileUpload,
    handleCancelFileUploadDestination,
    handleFileUploadDestination,
    handleConfirmFileOverwrite,
    handleCancelFileOverwrite,
    uploadConfirm,
    handleConfirmOverwrite,
    handleCancelOverwrite,
    handleDeleteFile,
    handleAddCategory,
    handleDeleteCategory,
    handleRemoveItem,
    handleUpdateField,
    handleUpdateItemDisplayName,
    handleReorderItems,
    handleDropFile,
    handleDropUrl,
    urlLinks,
    handleAddUrlLink,
    handleDeleteUrlLink,
    handleDragStart,
    handleDragEnd,
    handleEditAddItem,
    handleEditRemoveItem,
    handleEditItemDisplayName,
    handleEditSave,
    handleSave,
  } = editor;

  if (loading) {
    return (
      <Box sx={{ display: 'flex', flexDirection: 'column', minHeight: '100vh' }}>
        <LandingHeader />
        <Box
          sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center', flex: 1 }}
          role="status"
          aria-busy="true"
          data-state="loading"
        >
          <CircularProgress aria-label={tCommon('loading')} />
        </Box>
      </Box>
    );
  }

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', minHeight: '100vh' }}>
      <LandingHeader />
      <Container maxWidth="lg" sx={{ flex: 1, py: 4, px: { xs: 2, md: 4 } }}>
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 3 }}>
          <Typography
            variant="h3"
            component="h1"
            sx={{
              fontWeight: 700,
              color: 'text.primary',
              fontSize: { xs: '1.8rem', md: '2.4rem' },
            }}
          >
            {t('sitesEdit')}
          </Typography>
          <Box sx={{ display: 'flex', gap: 1 }}>
            <Button
              variant="contained"
              startIcon={<SaveIcon />}
              onClick={handleSave}
              sx={{
                textTransform: 'none',
                fontWeight: 600,
                borderRadius: 2,
                bgcolor: 'secondary.main',
                color: '#000000',
                '&:hover': { bgcolor: 'secondary.dark' },
              }}
            >
              {t('sitesSave')}
            </Button>
          </Box>
        </Box>

        <TextField
          label={t('siteDescription')}
          value={siteDescription}
          onChange={(e) => setSiteDescription(e.target.value)}
          fullWidth
          size="small"
          sx={{ mb: 3 }}
        />

        <Box sx={{ display: 'flex', gap: 3, flexDirection: { xs: 'column', md: 'row' } }}>
          <FileListPanel
            files={files}
            fileInputRef={fileInputRef}
            singleFileInputRef={singleFileInputRef}
            onUpload={handleUpload}
            onFileUpload={handleFileUpload}
            uploading={uploading}
            onDeleteFolderRequest={(folder, folderFiles) => setDeleteTarget({ kind: 'folder', folder, files: folderFiles })}
            onDeleteFileRequest={(file) => setDeleteTarget({ kind: 'file', file })}
            urlLinks={urlLinks}
            onAddUrlLink={handleAddUrlLink}
            onDeleteUrlLink={handleDeleteUrlLink}
            t={t}
          />
          <CategoryAreaPanel
            categories={categories}
            activeCategory={activeCategory}
            sensors={sensors}
            onDragStart={handleDragStart}
            onDragEnd={handleDragEnd}
            onDelete={handleDeleteCategory}
            onRemoveItem={handleRemoveItem}
            onUpdateField={handleUpdateField}
            onUpdateItemDisplayName={handleUpdateItemDisplayName}
            onReorderItems={handleReorderItems}
            onDropFile={handleDropFile}
            onDropUrl={handleDropUrl}
            onAdd={handleAddCategory}
            t={t}
          />
        </Box>
      </Container>
      {/* ファイル削除確認ダイアログ */}
      <Dialog open={!!deleteTarget} onClose={() => setDeleteTarget(null)} aria-labelledby="delete-dialog-title">
        <DialogTitle id="delete-dialog-title">{t('docsDelete')}</DialogTitle>
        <DialogContent>
          <DialogContentText>
            {deleteTarget?.kind === 'folder'
              ? t('docsDeleteFolderConfirm', { count: deleteTarget.files.length })
              : t('docsDeleteConfirm')}
            {deleteTarget && (
              <Box component="span" sx={{ display: 'block', mt: 1, fontWeight: 600 }}>
                {deleteTarget.kind === 'folder' ? `${deleteTarget.folder}/` : deleteTarget.file.name}
              </Box>
            )}
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleteTarget(null)}>{tCommon('cancel')}</Button>
          <Button onClick={handleDeleteFile} color="error" variant="contained">
            {t('docsDelete')}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={!!fileUploadFiles} onClose={handleCancelFileUploadDestination} aria-labelledby="upload-destination-dialog-title" fullWidth maxWidth="xs">
        <DialogTitle id="upload-destination-dialog-title">{t('docsUploadDestination')}</DialogTitle>
        <DialogContent>
          <List>
            <ListItem disablePadding>
              <ListItemButton onClick={() => void handleFileUploadDestination('')}>
                <ListItemText primary={t('docsUploadDestinationRoot')} />
              </ListItemButton>
            </ListItem>
            {(uploadFolders ?? []).map((folder) => (
              <ListItem key={folder} disablePadding>
                <ListItemButton onClick={() => void handleFileUploadDestination(folder)}>
                  <ListItemText primary={folder} />
                </ListItemButton>
              </ListItem>
            ))}
          </List>
        </DialogContent>
        <DialogActions><Button onClick={handleCancelFileUploadDestination}>{tCommon('cancel')}</Button></DialogActions>
      </Dialog>

      <Dialog open={!!fileOverwriteConfirm} onClose={handleCancelFileOverwrite} aria-labelledby="file-overwrite-dialog-title">
        <DialogTitle id="file-overwrite-dialog-title">{t('docsUploadFile')}</DialogTitle>
        <DialogContent>
          <DialogContentText>
            {fileOverwriteConfirm && t('docsUploadFileOverwrite', { names: fileOverwriteConfirm.names.join(', ') })}
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={handleCancelFileOverwrite}>{tCommon('cancel')}</Button>
          <Button onClick={() => void handleConfirmFileOverwrite()} color="error" variant="contained">{t('docsUploadFileOverwriteConfirm')}</Button>
        </DialogActions>
      </Dialog>

      {/* フォルダ上書き確認ダイアログ */}
      <Dialog open={!!uploadConfirm} onClose={handleCancelOverwrite} aria-labelledby="overwrite-dialog-title">
        <DialogTitle id="overwrite-dialog-title">{t('docsUpload')}</DialogTitle>
        <DialogContent>
          <DialogContentText>
            {uploadConfirm && t('docsUploadFolderOverwrite', { folder: uploadConfirm.folder, count: uploadConfirm.existingFiles.length })}
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={handleCancelOverwrite}>{tCommon('cancel')}</Button>
          <Button onClick={handleConfirmOverwrite} color="error" variant="contained">
            {t('docsUpload')}
          </Button>
        </DialogActions>
      </Dialog>

      {/* カテゴリ編集ダイアログ */}
      <Dialog open={!!editCategory} onClose={() => setEditCategory(null)} maxWidth="sm" fullWidth aria-labelledby="edit-dialog-title">
        <DialogTitle id="edit-dialog-title">{t('sitesEdit')}</DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: '16px !important' }}>
          <TextField
            label={t('sitesCategoryTitle')}
            defaultValue={editCategory?.title ?? ''}
            onChange={(e) => { editFormRef.current.title = e.target.value; }}
            fullWidth
            size="small"
          />
          <TextField
            label={t('sitesCategoryDescription')}
            defaultValue={editCategory?.description ?? ''}
            onChange={(e) => { editFormRef.current.description = e.target.value; }}
            fullWidth
            size="small"
            multiline
            rows={3}
          />

          <Typography variant="subtitle2" sx={{ fontWeight: 600, mt: 1 }}>
            {t('sitesCategoryItems')}
          </Typography>

          {editItems.length === 0 ? (
            <Typography variant="body2" color="text.secondary">
              {t('sitesCategoryEmpty')}
            </Typography>
          ) : (
            <List dense disablePadding>
              {editItems.map((item) => (
                <ListItem
                  key={item.docKey}
                  disablePadding
                  secondaryAction={
                    <IconButton
                      edge="end"
                      size="small"
                      aria-label={t('sitesCategoryRemoveItem')}
                      onClick={() => handleEditRemoveItem(item.docKey)}
                      sx={{ '&:hover': { color: 'error.main' } }}
                    >
                      <DeleteIcon fontSize="small" />
                    </IconButton>
                  }
                  sx={{ pr: 5 }}
                >
                  <ListItemText
                    primary={
                      <TextField
                        size="small"
                        variant="standard"
                        defaultValue={item.displayName}
                        onChange={(e) => handleEditItemDisplayName(item.docKey, e.target.value)}
                        fullWidth
                        placeholder={t('sitesItemDisplayName')}
                      />
                    }
                    secondary={item.docKey}
                  />
                </ListItem>
              ))}
            </List>
          )}

          <Typography variant="caption" sx={{ fontWeight: 600, color: 'text.secondary' }}>
            {t('sitesCategoryAddItem')}
          </Typography>
          <Box sx={{ maxHeight: 200, overflow: 'auto', border: 1, borderColor: 'divider', borderRadius: 1 }}>
            <List dense disablePadding>
              {files.map((file) => {
                const alreadyAdded = editItems.some((item) => item.docKey === file.key);
                return (
                  <ListItem key={file.key} disablePadding>
                    <Button
                      size="small"
                      onClick={() => handleEditAddItem(file)}
                      disabled={alreadyAdded}
                      fullWidth
                      sx={{ justifyContent: 'flex-start', textTransform: 'none', px: 2, opacity: alreadyAdded ? 0.5 : 1 }}
                    >
                      {file.name}
                    </Button>
                  </ListItem>
                );
              })}
            </List>
          </Box>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setEditCategory(null)}>{tCommon('cancel')}</Button>
          <Button onClick={handleEditSave} variant="contained">{tCommon('ok')}</Button>
        </DialogActions>
      </Dialog>

      {/* スナックバー */}
      <Snackbar
        open={!!snackbar}
        autoHideDuration={4000}
        onClose={() => setSnackbar(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      >
        {snackbar ? (
          <Alert severity={snackbar.severity} onClose={() => setSnackbar(null)} variant="filled" role={snackbar.severity === 'error' ? 'alert' : 'status'}>
            {snackbar.message}
          </Alert>
        ) : undefined}
      </Snackbar>
    </Box>
  );
}
