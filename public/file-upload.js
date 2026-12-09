/*
 * Copyright (C) 2025 Qopy App
 * 
 * This file is part of Qopy.
 * 
 * Qopy is dual-licensed:
 * 
 * 1. GNU Affero General Public License v3.0 (AGPL-3.0)
 *    For open source use. See LICENSE-AGPL for details.
 * 
 * 2. Commercial License
 *    For proprietary/commercial use. Contact qopy.quiet156@passmail.net
 * 
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.
 */

// File Upload Manager for Qopy
const FILE_UPLOAD_DEBUG = false;

class FileUploadManager {
    constructor() {
        this.currentUpload = null;
        this.uploadQueue = [];
        this.chunkSize = 5 * 1024 * 1024; // 5MB chunks
        this.maxFileSize = 100 * 1024 * 1024; // 100MB
        this.init();
    }

    init() {
        this.setupEventListeners();
        this.setupDropZone();
    }

    setupEventListeners() {
        // File input change
        const fileInput = document.getElementById('file-input');
        if (fileInput) {
            fileInput.addEventListener('change', (e) => {
                if (e.target.files.length > 0) {
                    this.handleFileSelection(e.target.files[0]);
                }
            });
        }

        // Upload button click
        const uploadButton = document.getElementById('file-upload-button');
        if (uploadButton) {
            uploadButton.addEventListener('click', () => {
                this.startUpload();
            });
        }

        // Cancel upload button
        const cancelButton = document.getElementById('cancel-upload-button');
        if (cancelButton) {
            cancelButton.addEventListener('click', () => {
                this.cancelUpload();
            });
        }

        // Cancel upload button (progress section)
        const cancelButtonProgress = document.getElementById('cancel-upload-button-progress');
        if (cancelButtonProgress) {
            cancelButtonProgress.addEventListener('click', () => {
                this.cancelUpload();
            });
        }

        // File reset button
        const fileResetButton = document.getElementById('file-reset-button');
        if (fileResetButton) {
            fileResetButton.addEventListener('click', () => {
                this.resetFileSelection();
            });
        }

        // Password checkbox toggle
        const passwordCheckbox = document.getElementById('file-password-checkbox');
        const passwordSection = document.getElementById('file-password-section');
        if (passwordCheckbox && passwordSection) {
            passwordCheckbox.addEventListener('change', () => {
                if (passwordCheckbox.checked) {
                    passwordSection.style.display = 'block';
                    const passwordInput = document.getElementById('file-password-input');
                    if (passwordInput) {
                        passwordInput.focus();
                    }
                } else {
                    passwordSection.style.display = 'none';
                }
            });
        }
    }

    setupDropZone() {
        const dropZone = document.getElementById('file-drop-zone');
        if (!dropZone) return;

        // Prevent default drag behaviors
        ['dragenter', 'dragover', 'dragleave', 'drop'].forEach(eventName => {
            dropZone.addEventListener(eventName, (e) => {
                e.preventDefault();
                e.stopPropagation();
            });
        });

        // Highlight drop zone when item is dragged over it
        ['dragenter', 'dragover'].forEach(eventName => {
            dropZone.addEventListener(eventName, () => {
                dropZone.classList.add('drag-over');
            });
        });

        ['dragleave', 'drop'].forEach(eventName => {
            dropZone.addEventListener(eventName, () => {
                dropZone.classList.remove('drag-over');
            });
        });

        // Handle dropped files
        dropZone.addEventListener('drop', (e) => {
            const files = e.dataTransfer.files;
            if (files.length > 0) {
                this.handleFileSelection(files[0]);
            }
        });

        // Click to select file
        dropZone.addEventListener('click', () => {
            const fileInput = document.getElementById('file-input');
            if (fileInput) {
                fileInput.click();
            }
        });
    }

    handleFileSelection(file) {
        FILE_UPLOAD_DEBUG && console.log('File selected:', file.name, '(' + this.formatFileSize(file.size) + ')');

        // Validate file size
        if (file.size > this.maxFileSize) {
            this.showError(qT('fu.too_large', { max: this.formatFileSize(this.maxFileSize) }));
            return;
        }

        if (file.size === 0) {
            this.showError(qT('fu.empty'));
            return;
        }

        // Store file for upload
        this.selectedFile = file;
        this.updateFileInfo(file);
        this.showUploadControls(true);
    }

    updateFileInfo(file) {
        const fileInfoContainer = document.getElementById('file-info-container');
        const fileName = document.getElementById('selected-file-name');
        const fileSize = document.getElementById('selected-file-size');
        const fileType = document.getElementById('selected-file-type');

        if (fileInfoContainer) {
            fileInfoContainer.style.display = 'block';
        }

        if (fileName) {
            fileName.textContent = file.name;
        }

        if (fileSize) {
            fileSize.textContent = this.formatFileSize(file.size);
        }

        if (fileType) {
            fileType.textContent = file.type || qT('fu.unknown_type');
        }
    }

    resetFileSelection() {
        // Clear selected file
        this.selectedFile = null;
        
        // Clear file input
        const fileInput = document.getElementById('file-input');
        if (fileInput) {
            fileInput.value = '';
        }
        
        // Hide file info container
        const fileInfoContainer = document.getElementById('file-info-container');
        if (fileInfoContainer) {
            fileInfoContainer.style.display = 'none';
        }
        
        // Hide and reset upload controls
        this.showUploadControls(false);
        this.resetUploadControls();
        
        // Hide progress container if visible
        const progressContainer = document.getElementById('upload-progress-container');
        if (progressContainer) {
            progressContainer.style.display = 'none';
        }
        
        FILE_UPLOAD_DEBUG && console.log('File selection reset');
    }

    resetUploadControls() {
        // Reset checkboxes
        const oneTimeCheckbox = document.getElementById('file-one-time-checkbox');
        const passwordCheckbox = document.getElementById('file-password-checkbox');
        const passwordSection = document.getElementById('file-password-section');
        const passwordInput = document.getElementById('file-password-input');
        const expirationSelect = document.getElementById('file-expiration');
        
        if (oneTimeCheckbox) {
            oneTimeCheckbox.checked = false;
        }
        
        if (passwordCheckbox) {
            passwordCheckbox.checked = false;
        }
        
        if (passwordSection) {
            passwordSection.style.display = 'none';
        }
        
        if (passwordInput) {
            passwordInput.value = '';
        }
        
        if (expirationSelect) {
            expirationSelect.value = '30min'; // Reset to default
        }
    }

    showUploadControls(show) {
        const uploadControls = document.getElementById('file-upload-controls');
        if (uploadControls) {
            uploadControls.style.display = show ? 'block' : 'none';
        }

        const dropZone = document.getElementById('file-drop-zone');
        if (dropZone) {
            dropZone.style.display = show ? 'none' : 'block';
        }
    }

    async startUpload() {
        if (!this.selectedFile) {
            this.showError(qT('fu.none'));
            return;
        }

        try {
            FILE_UPLOAD_DEBUG && console.log('Starting upload for:', this.selectedFile.name);
            
            // Get form settings
            const expiration = document.getElementById('file-expiration')?.value || '24hr';
            const requiresAccessCode = document.getElementById('file-password-checkbox')?.checked || false;
            const oneTime = document.getElementById('file-one-time-checkbox')?.checked || false;

            // Store access code for later use during completion
            const accessCode = requiresAccessCode ? document.getElementById('file-password-input')?.value?.trim() : null;
            
            // Initiate upload
            const uploadSession = await this.initiateUpload(this.selectedFile, {
                expiration,
                hasPassword: requiresAccessCode,
                oneTime
            });

            this.currentUpload = uploadSession;
            this.currentUploadSession = uploadSession; // Store for URL generation
            
            // Store access code in session for completion
            if (accessCode) {
                this.currentUploadSession.accessCode = accessCode;
                FILE_UPLOAD_DEBUG && console.log('Stored access code in session for completion');
            }
            FILE_UPLOAD_DEBUG && console.log('Upload session created:', uploadSession.uploadId);

            // Show progress UI
            this.showProgressUI(true);
            this.updateProgress(0, 0, uploadSession.totalChunks);

            // Upload chunks (this also completes the upload)
            const result = await this.uploadChunks(this.selectedFile, uploadSession);
            
            FILE_UPLOAD_DEBUG && console.log('Upload completed:', result);
            this.showUploadSuccess(result);

        } catch (error) {
            console.error('Upload failed:', error);
            this.showError(qT('fu.failed', { msg: error.message }));
        } finally {
            this.currentUpload = null;
            this.showProgressUI(false);
        }
    }

    // Generate URL secret (same as in main Qopy app)
    generateUrlSecret() {
        const array = new Uint8Array(32); // 32 bytes = 256 bits
        window.crypto.getRandomValues(array);
        return Array.from(array, byte => byte.toString(16).padStart(2, '0')).join('');
    }

    // Generate hash-based anonymous filename (no extension needed)
    async generateHashFilename() {
        // Generate a random hash for filename
        const array = new Uint8Array(16); // 16 bytes = 32 hex chars
        window.crypto.getRandomValues(array);
        const hash = Array.from(array, byte => byte.toString(16).padStart(2, '0')).join('');
        
        // Options for anonymous filename:
        // return `${hash}.bin`;     // Generic binary file
        // return `${hash}`;         // No extension (current)
        // return `${hash}.enc`;     // Encrypted file
        // return `${hash}.qopy`;    // Custom extension
        
        return `${hash}`; // No extension - clean anonymous filename
    }

    // Add minimal padding only for very small files to obscure tiny content
    addMinimalPadding(data) {
        const originalSize = data.length;
        const minimumSize = 10 * 1024; // 10KB minimum for small files
        
        // Only pad files smaller than 10KB
        if (originalSize >= minimumSize) {
            FILE_UPLOAD_DEBUG && console.log(`File size ${originalSize} bytes >= 10KB, no padding needed`);
            return data; // No padding for larger files
        }
        
        const paddingSize = minimumSize - originalSize;
        FILE_UPLOAD_DEBUG && console.log(`Minimal padding: ${originalSize} bytes → ${minimumSize} bytes (+${paddingSize} padding)`);
        
        // Generate cryptographically secure random padding
        const padding = new Uint8Array(paddingSize);
        window.crypto.getRandomValues(padding);
        
        // Combine original data + padding + size marker (4 bytes for original size)
        const result = new Uint8Array(originalSize + paddingSize + 4);
        result.set(data, 0);                                    // Original data first
        result.set(padding, originalSize);                      // Random padding
        
        // Add original size as 4-byte integer at the end (for decryption)
        const sizeBytes = new ArrayBuffer(4);
        new DataView(sizeBytes).setUint32(0, originalSize, false); // Big-endian
        result.set(new Uint8Array(sizeBytes), originalSize + paddingSize);
        
        return result;
    }

    // Embed encrypted metadata into file for zero-knowledge retrieval (V3 format)
    async embedMetadata(fileData, originalFilename, originalSize, originalMimeType, compatibleSecret) {
        const metadata = {
            filename: originalFilename,
            size: originalSize,
            mimeType: originalMimeType,
            timestamp: Date.now(),
            version: 'v3'
        };

        const metadataJson = JSON.stringify(metadata);
        const encoder = new TextEncoder();
        const metadataBytes = encoder.encode(metadataJson);

        FILE_UPLOAD_DEBUG && console.log(`Embedding V3 encrypted metadata: ${metadataJson}`);

        // V3: random salt + random IV for metadata encryption
        const metaSalt = new Uint8Array(32);
        window.crypto.getRandomValues(metaSalt);
        const metaIV = new Uint8Array(12);
        window.crypto.getRandomValues(metaIV);

        const metadataKey = await this.generateKeyV3(null, compatibleSecret, metaSalt);

        const encryptedMetadata = await window.crypto.subtle.encrypt(
            { name: 'AES-GCM', iv: metaIV },
            metadataKey,
            metadataBytes
        );

        // V3 metadata payload: [version:1][salt:32][IV:12][ciphertext]
        const encryptedMetadataRaw = new Uint8Array(encryptedMetadata);
        const encryptedMetadataArray = new Uint8Array(1 + metaSalt.length + metaIV.length + encryptedMetadataRaw.length);
        encryptedMetadataArray[0] = 0x03;
        encryptedMetadataArray.set(metaSalt, 1);
        encryptedMetadataArray.set(metaIV, 1 + metaSalt.length);
        encryptedMetadataArray.set(encryptedMetadataRaw, 1 + metaSalt.length + metaIV.length);

        // Create final file structure: [4 bytes: metadata_length][encrypted_metadata][file_data]
        const metadataLengthBytes = new ArrayBuffer(4);
        new DataView(metadataLengthBytes).setUint32(0, encryptedMetadataArray.length, true); // Little-endian

        const finalFile = new Uint8Array(4 + encryptedMetadataArray.length + fileData.length);
        finalFile.set(new Uint8Array(metadataLengthBytes), 0);
        finalFile.set(encryptedMetadataArray, 4);
        finalFile.set(fileData, 4 + encryptedMetadataArray.length);

        FILE_UPLOAD_DEBUG && console.log(`V3 metadata embedded: ${metadataJson.length} chars → ${encryptedMetadataArray.length} encrypted bytes`);
        return finalFile;
    }

    // Generate secure passphrase (like Proton Drive's recovery phrases) for enhanced security
    generateSecurePassphrase() {
        FILE_UPLOAD_DEBUG && console.log('[ENTROPY] Generating enhanced secure passphrase...');
        
        const startTime = performance.now();
        
        // Generate 256 bits of entropy (32 bytes) for maximum security
        const entropyBytes = new Uint8Array(32);
        window.crypto.getRandomValues(entropyBytes);
        
        // Convert to base64 for a longer, more secure passphrase
        const base64Passphrase = btoa(String.fromCharCode.apply(null, entropyBytes));
        
        const generationTime = performance.now() - startTime;
        
        FILE_UPLOAD_DEBUG && console.log('Enhanced passphrase generated:', {
            type: 'BASE64_ENCODED',
            entropyBits: 256,
            length: base64Passphrase.length,
            preview: base64Passphrase.substring(0, 8) + '...',
            format: 'Proton Drive style',
            generationTime: generationTime.toFixed(2) + 'ms'
        });
        
        return base64Passphrase;
    }

    // Alternative: Generate BIP39-style word-based passphrase (like Proton Drive)
    generateWordBasedPassphrase() {
        // Simple word list for demonstration (in production, use full BIP39 wordlist)
        const words = [
            'abandon', 'ability', 'able', 'about', 'above', 'absent', 'absorb', 'abstract',
            'absurd', 'abuse', 'access', 'accident', 'account', 'accuse', 'achieve', 'acid',
            'acoustic', 'acquire', 'across', 'action', 'actor', 'actress', 'actual', 'adapt',
            'add', 'addict', 'address', 'adjust', 'admit', 'adult', 'advance', 'advice',
            'aerobic', 'affair', 'afford', 'afraid', 'again', 'agent', 'agree', 'ahead',
            'aim', 'air', 'airport', 'aisle', 'alarm', 'album', 'alcohol', 'alert',
            'alien', 'all', 'alley', 'allow', 'almost', 'alone', 'alpha', 'already',
            'also', 'alter', 'always', 'amateur', 'amazing', 'among', 'amount', 'amused',
            'analyst', 'anchor', 'ancient', 'anger', 'angle', 'angry', 'animal', 'ankle',
            'announce', 'annual', 'another', 'answer', 'antenna', 'antique', 'anxiety', 'any',
            'apart', 'apology', 'appear', 'apple', 'approve', 'april', 'arch', 'arctic',
            'area', 'arena', 'argue', 'arm', 'armed', 'armor', 'army', 'around',
            'arrange', 'arrest', 'arrive', 'arrow', 'art', 'artist', 'artwork', 'ask',
            'aspect', 'assault', 'asset', 'assist', 'assume', 'asthma', 'athlete', 'atom',
            'attack', 'attend', 'attitude', 'attract', 'auction', 'audit', 'august', 'aunt',
            'author', 'auto', 'autumn', 'average', 'avocado', 'avoid', 'awake', 'aware'
        ];
        
        // Generate 12 words for good entropy (like Proton's recovery phrases)
        const passphrase = [];
        for (let i = 0; i < 12; i++) {
            const randomIndex = Math.floor(Math.random() * words.length);
            passphrase.push(words[randomIndex]);
        }
        
        const wordPassphrase = passphrase.join(' ');
        FILE_UPLOAD_DEBUG && console.log(`Generated word-based passphrase: 12 words (~128 bits entropy)`);
        return wordPassphrase;
    }

    // Generate enhanced passphrase for uploads (V3 only)
    generateCompatibleSecret(enhanced = true) {
        FILE_UPLOAD_DEBUG && console.group('[SECRET GENERATION] Compatible Secret Creation');
        
        const startTime = performance.now();
        
        try {
            const secret = this.generateSecurePassphrase();
            const totalTime = performance.now() - startTime;
            
            FILE_UPLOAD_DEBUG && console.log('Compatible secret generated:', {
                type: 'ENHANCED_PASSPHRASE',
                length: secret.length,
                preview: secret.substring(0, 8) + '...',
                entropy: '256-bit',
                generationTime: totalTime.toFixed(2) + 'ms'
            });
            
            FILE_UPLOAD_DEBUG && console.groupEnd();
            return secret;
        } catch (error) {
            const totalTime = performance.now() - startTime;
            console.error('Secret generation error:', {
                error: error.message,
                totalTime: totalTime.toFixed(2) + 'ms'
            });
            FILE_UPLOAD_DEBUG && console.groupEnd();
            throw error;
        }
    }

    // V3 key derivation: per-clip random salt, 600k iterations (OWASP 2025)
    async generateKeyV3(password, urlSecret, saltBytes) {
        // Single source of truth: delegate to the shared QopyCrypto implementation
        // (identical V3 KDF — PBKDF2 600k / SHA-256 → AES-256-GCM key).
        return window.QopyCrypto.generateKeyV3(password, urlSecret, saltBytes);
    }

    async initiateUpload(file, options = {}) {
        const uploadStartTime = performance.now();
        FILE_UPLOAD_DEBUG && console.group('[UPLOAD INIT] Starting Compatible File Upload');
        
        try {
            // Generate enhanced passphrase for new uploads (V3 only)
            FILE_UPLOAD_DEBUG && console.log('Generating compatible secret for upload...');
            const compatibleSecret = this.generateCompatibleSecret(true); // true = enhanced mode
            
            // Store original file metadata for success display
            this.storeOriginalMetadata(file.name, file.size, file.type);
            FILE_UPLOAD_DEBUG && console.log('Original metadata stored for success display');
            
            // Generate hash-based anonymous filename
            FILE_UPLOAD_DEBUG && console.log('Generating anonymous filename...');
            const anonymousFilename = await this.generateHashFilename();
            FILE_UPLOAD_DEBUG && console.log('Anonymous filename generated:', anonymousFilename);
            
            // Read file data and apply minimal padding only for small files
            FILE_UPLOAD_DEBUG && console.log('Reading file data and applying padding logic...');
            const fileReadStart = performance.now();
            const fileBuffer = await file.arrayBuffer();
            const originalData = new Uint8Array(fileBuffer);
            const fileReadTime = performance.now() - fileReadStart;
            
            FILE_UPLOAD_DEBUG && console.log('File read completed:', {
                originalSize: originalData.length,
                readTime: fileReadTime.toFixed(2) + 'ms'
            });
            
            const paddingStart = performance.now();
            const paddedData = this.addMinimalPadding(originalData);
            const paddingTime = performance.now() - paddingStart;
            
            const paddingApplied = paddedData.length !== originalData.length;
            FILE_UPLOAD_DEBUG && console.log('Padding analysis:', {
                paddingApplied,
                originalSize: originalData.length,
                paddedSize: paddedData.length,
                paddingAdded: paddedData.length - originalData.length,
                paddingTime: paddingTime.toFixed(2) + 'ms'
            });
            
            // Embed metadata (including MIME type) into padded data
            FILE_UPLOAD_DEBUG && console.log('Embedding encrypted metadata...');
            const metadataStart = performance.now();
            const fileWithMetadata = await this.embedMetadata(
                paddedData, 
                file.name, 
                file.size, 
                file.type,
                compatibleSecret
            );
            const metadataTime = performance.now() - metadataStart;
            
            FILE_UPLOAD_DEBUG && console.log('Metadata embedding completed:', {
                finalSize: fileWithMetadata.length,
                metadataOverhead: fileWithMetadata.length - paddedData.length,
                embeddingTime: metadataTime.toFixed(2) + 'ms'
            });
            
            const uploadPreparationTime = performance.now() - uploadStartTime;
            
            FILE_UPLOAD_DEBUG && console.log(`V3 zero-knowledge upload preparation completed:`, {
                original: {
                    filename: file.name,
                    size: file.size,
                    sizeFormatted: this.formatFileSize(file.size),
                    mimeType: file.type
                },
                processed: {
                    anonymousFilename,
                    finalSize: fileWithMetadata.length,
                    finalSizeFormatted: this.formatFileSize(fileWithMetadata.length),
                    serverMimeType: 'application/octet-stream'
                },
                security: {
                    secretType: compatibleSecret.length >= 40 ? 'Enhanced' : 'Short',
                    secretLength: compatibleSecret.length,
                    paddingApplied,
                    metadataEncrypted: true
                },
                performance: {
                    preparationTime: uploadPreparationTime.toFixed(2) + 'ms',
                    fileReadTime: fileReadTime.toFixed(2) + 'ms',
                    paddingTime: paddingTime.toFixed(2) + 'ms',
                    metadataTime: metadataTime.toFixed(2) + 'ms'
                }
            });
            
            const totalChunks = Math.ceil(fileWithMetadata.length / this.chunkSize);
            const requestBody = {
                filename: anonymousFilename,
                totalChunks,
                expiration: options.expiration || '24hr',
                hasPassword: options.hasPassword || false,
                oneTime: options.oneTime || false,
                quickShare: options.quickShare || false,
                contentType: 'file',
                isTextContent: false
            };
            
            FILE_UPLOAD_DEBUG && console.log('Making upload initiation request to server...', requestBody);
            const serverRequestStart = performance.now();
            
            const response = await fetch('/api/upload/initiate', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify(requestBody)
            });
            
            const serverRequestTime = performance.now() - serverRequestStart;
            
            if (!response.ok) {
                const error = await response.json();
                console.error('Server upload initiation failed:', {
                    status: response.status,
                    statusText: response.statusText,
                    error: error.message,
                    serverRequestTime: serverRequestTime.toFixed(2) + 'ms'
                });
                throw new Error(error.message || 'Failed to initiate upload');
            }
            
            const result = await response.json();
            const totalInitTime = performance.now() - uploadStartTime;
            
            FILE_UPLOAD_DEBUG && console.log('Upload session initiated successfully:', {
                uploadId: result.uploadId,
                chunkSize: result.chunkSize,
                totalChunks: result.totalChunks,
                serverRequestTime: serverRequestTime.toFixed(2) + 'ms',
                totalInitTime: totalInitTime.toFixed(2) + 'ms'
            });
            
            // Store compatible secret and prepared file data for upload
            result.compatibleSecret = compatibleSecret;
            result.fileDataToUpload = fileWithMetadata;
            
            FILE_UPLOAD_DEBUG && console.groupEnd();
            return result;
            
        } catch (error) {
            const totalTime = performance.now() - uploadStartTime;
            console.error('Upload initiation failed:', {
                error: error.message,
                fileName: file.name,
                fileSize: file.size,
                totalTime: totalTime.toFixed(2) + 'ms'
            });
            FILE_UPLOAD_DEBUG && console.groupEnd();
            throw error;
        }
    }

    async uploadChunks(file, uploadSession) {
        const uploadStartTime = performance.now();
        FILE_UPLOAD_DEBUG && console.group('[UPLOAD CHUNKS] Compatible File Upload');
        
        try {
            const { uploadId, chunkSize, totalChunks, compatibleSecret, fileDataToUpload } = uploadSession;

            // Get access code settings from form
            const requiresAccessCode = document.getElementById('file-password-checkbox')?.checked || false;
            const accessCode = requiresAccessCode ? document.getElementById('file-password-input')?.value?.trim() : null;
            
            FILE_UPLOAD_DEBUG && console.log('Access code settings analysis:', {
                requiresAccessCode,
                accessCodeLength: accessCode ? accessCode.length : 0,
                accessCodeProvided: requiresAccessCode && accessCode
            });
            
            if (requiresAccessCode && !accessCode) {
                throw new Error(qT('fu.code_missing'));
            }

            // V3 encryption: random salt + random IV + 600k iterations
            FILE_UPLOAD_DEBUG && console.log('Preparing V3 encryption (600k iterations, random salt/IV)...');
            const encryptionStart = performance.now();

            const salt = new Uint8Array(32);
            window.crypto.getRandomValues(salt);
            const iv = new Uint8Array(12);
            window.crypto.getRandomValues(iv);
            const encryptionKey = await this.generateKeyV3(null, compatibleSecret, salt);

            const encryptionPrepTime = performance.now() - encryptionStart;

            FILE_UPLOAD_DEBUG && console.log('V3 encryption prepared:', {
                keyType: 'secret-only',
                accessCode: accessCode ? 'enabled' : 'disabled',
                secretLength: compatibleSecret.length,
                ivLength: iv.length,
                saltLength: salt.length,
                dataSize: fileDataToUpload.length,
                dataSizeFormatted: this.formatFileSize(fileDataToUpload.length),
                preparationTime: encryptionPrepTime.toFixed(2) + 'ms'
            });

            // Encrypt the entire file data with metadata
            FILE_UPLOAD_DEBUG && console.log('Encrypting file data...');
            const fileEncryptionStart = performance.now();

            const encryptedData = await window.crypto.subtle.encrypt(
                { name: 'AES-GCM', iv: iv },
                encryptionKey,
                fileDataToUpload
            );

            const fileEncryptionTime = performance.now() - fileEncryptionStart;
            const encryptedArray = new Uint8Array(encryptedData);

            // V3 payload: [version:1][salt:32][IV:12][ciphertext]
            const finalData = new Uint8Array(1 + salt.length + iv.length + encryptedArray.length);
            finalData[0] = 0x03;
            finalData.set(salt, 1);
            finalData.set(iv, 1 + salt.length);
            finalData.set(encryptedArray, 1 + salt.length + iv.length);
            
            FILE_UPLOAD_DEBUG && console.log(`File encryption completed:`, {
                originalSize: fileDataToUpload.length,
                encryptedSize: encryptedArray.length,
                ivSize: iv.length,
                finalSize: finalData.length,
                encryptionOverhead: encryptedArray.length - fileDataToUpload.length,
                compressionRatio: (encryptedArray.length / fileDataToUpload.length * 100).toFixed(2) + '%',
                encryptionTime: fileEncryptionTime.toFixed(2) + 'ms'
            });

            // Upload chunks with parallel concurrency for speed
            FILE_UPLOAD_DEBUG && console.log('Starting chunk upload process (parallel, concurrency=3)...');
            const chunkUploadStart = performance.now();
            let totalBytesUploaded = 0;
            let completedChunks = 0;
            let uploadAborted = false;
            let uploadError = null;

            // Concurrency-limited parallel upload (max 3 in flight)
            const UPLOAD_CONCURRENCY = 3;
            const chunkIndices = Array.from({ length: totalChunks }, (_, i) => i);
            let nextIndex = 0;

            const uploadOneChunk = async () => {
                while (nextIndex < chunkIndices.length && !uploadAborted) {
                    const chunkIndex = nextIndex++;
                    const chunkStart = performance.now();
                    const start = chunkIndex * chunkSize;
                    const end = Math.min(start + chunkSize, finalData.length);
                    const chunk = finalData.slice(start, end);

                    FILE_UPLOAD_DEBUG && console.log(`[CHUNK ${chunkIndex + 1}/${totalChunks}] Uploading chunk:`, {
                        chunkIndex,
                        start,
                        end,
                        chunkSize: chunk.length,
                        chunkSizeFormatted: this.formatFileSize(chunk.length)
                    });

                    const formData = new FormData();
                    formData.append('chunk', new Blob([chunk], { type: 'application/octet-stream' }));
                    formData.append('chunkIndex', chunkIndex.toString());

                    const chunkRequestStart = performance.now();
                    const response = await this.fetchWithRetry(
                        `/api/upload/chunk/${uploadId}/${chunkIndex}`,
                        { method: 'POST', body: formData },
                        { chunkLabel: `Chunk ${chunkIndex + 1}/${totalChunks}` }
                    );
                    const chunkRequestTime = performance.now() - chunkRequestStart;

                    if (!response.ok) {
                        const error = await response.json();
                        console.error(`[CHUNK ${chunkIndex + 1}] Upload failed:`, {
                            chunkIndex,
                            status: response.status,
                            error: error.message,
                            requestTime: chunkRequestTime.toFixed(2) + 'ms'
                        });
                        uploadAborted = true;
                        uploadError = new Error(`Chunk upload failed: ${error.message}`);
                        return;
                    }

                    totalBytesUploaded += chunk.length;
                    completedChunks++;
                    const progressRaw = (completedChunks / totalChunks) * 100;
                    const progress = Math.min(100, Math.max(0, Math.round(progressRaw)));
                    const chunkTime = performance.now() - chunkStart;

                    FILE_UPLOAD_DEBUG && console.log(`[CHUNK ${chunkIndex + 1}/${totalChunks}] Upload successful:`, {
                        progress: progress + '%',
                        bytesUploaded: totalBytesUploaded,
                        bytesUploadedFormatted: this.formatFileSize(totalBytesUploaded),
                        chunkTime: chunkTime.toFixed(2) + 'ms',
                        requestTime: chunkRequestTime.toFixed(2) + 'ms'
                    });

                    this.updateUploadProgress(progress);
                }
            };

            // Launch up to UPLOAD_CONCURRENCY workers
            const workers = [];
            for (let i = 0; i < Math.min(UPLOAD_CONCURRENCY, totalChunks); i++) {
                workers.push(uploadOneChunk());
            }
            await Promise.all(workers);

            if (uploadError) {
                throw uploadError;
            }

            const chunkUploadTime = performance.now() - chunkUploadStart;

            FILE_UPLOAD_DEBUG && console.log('All chunks uploaded successfully:', {
                totalChunks,
                totalBytesUploaded,
                totalBytesUploadedFormatted: this.formatFileSize(totalBytesUploaded),
                chunkUploadTime: chunkUploadTime.toFixed(2) + 'ms',
                averageChunkTime: (chunkUploadTime / totalChunks).toFixed(2) + 'ms'
            });

            // Complete upload with access code if required
            FILE_UPLOAD_DEBUG && console.log('Completing upload...');
            const completeStart = performance.now();
            
            // Use the completeUpload method to handle access code properly
            FILE_UPLOAD_DEBUG && console.log('Using completeUpload method for access code handling');
            const result = await this.completeUpload(uploadId);
            
            const completeTime = performance.now() - completeStart;
            const totalUploadTime = performance.now() - uploadStartTime;
            
            FILE_UPLOAD_DEBUG && console.log('Upload completed successfully:', {
                uploadId,
                result,
                performance: {
                    encryptionPrepTime: encryptionPrepTime.toFixed(2) + 'ms',
                    fileEncryptionTime: fileEncryptionTime.toFixed(2) + 'ms',
                    chunkUploadTime: chunkUploadTime.toFixed(2) + 'ms',
                    completeTime: completeTime.toFixed(2) + 'ms',
                    totalUploadTime: totalUploadTime.toFixed(2) + 'ms'
                }
            });
            
            FILE_UPLOAD_DEBUG && console.groupEnd();
            return result;
            
        } catch (error) {
            const totalTime = performance.now() - uploadStartTime;
            console.error('Compatible chunk upload failed:', {
                error: error.message,
                uploadId: uploadSession.uploadId,
                totalTime: totalTime.toFixed(2) + 'ms'
            });
            FILE_UPLOAD_DEBUG && console.groupEnd();
            throw error;
        }
    }

    /**
     * Retry wrapper for chunk upload fetch requests.
     * Retries up to maxRetries times with exponential backoff (1s, 2s, 4s) on:
     *   - Network errors (fetch throws)
     *   - Server errors (5xx responses)
     * Does NOT retry on client errors (4xx) since those indicate a permanent problem.
     * Safe to retry because the server returns 409 for duplicate chunks.
     */
    async fetchWithRetry(url, options, { maxRetries = 3, chunkLabel = '' } = {}) {
        for (let attempt = 0; attempt <= maxRetries; attempt++) {
            try {
                const response = await fetch(url, options);

                // Don't retry client errors (4xx) — they won't succeed on retry
                if (response.ok || (response.status >= 400 && response.status < 500)) {
                    return response;
                }

                // Server error (5xx) — retry if attempts remain
                if (attempt < maxRetries) {
                    const delay = Math.pow(2, attempt) * 1000; // 1s, 2s, 4s
                    FILE_UPLOAD_DEBUG && console.warn(`${chunkLabel} Server error ${response.status}, retrying in ${delay}ms (attempt ${attempt + 1}/${maxRetries})`);
                    await new Promise(resolve => setTimeout(resolve, delay));
                    continue;
                }

                return response; // Final attempt — return the error response
            } catch (networkError) {
                // Network failure (offline, DNS, timeout, etc.)
                if (attempt < maxRetries) {
                    const delay = Math.pow(2, attempt) * 1000;
                    FILE_UPLOAD_DEBUG && console.warn(`${chunkLabel} Network error, retrying in ${delay}ms (attempt ${attempt + 1}/${maxRetries}):`, networkError.message);
                    await new Promise(resolve => setTimeout(resolve, delay));
                    continue;
                }
                throw networkError; // Final attempt — propagate the error
            }
        }
    }

    async uploadChunk(uploadId, chunkNumber, chunk, encryptionOptions = {}) {
        FILE_UPLOAD_DEBUG && console.log(`uploadChunk called for chunk ${chunkNumber}:`, {
            hasPassword: !!encryptionOptions.password,
            hasUrlSecret: !!encryptionOptions.urlSecret,
            urlSecret: encryptionOptions.urlSecret ? 'present' : 'none'
        });

        let chunkData = await chunk.arrayBuffer();
        FILE_UPLOAD_DEBUG && console.log(`Original chunk size: ${chunkData.byteLength} bytes`);
        
        // Encrypt chunk based on one of three branches:
        // 1. Encrypted: password/urlSecret provided and not pre-encrypted → encrypt with AES-256-GCM
        // 2. Pre-encrypted: content already encrypted client-side → pass through as-is
        // 3. No options: no encryption credentials → upload raw (only for non-sensitive content)
        if ((encryptionOptions.password || encryptionOptions.urlSecret) && !encryptionOptions.preEncrypted) {
            try {
                FILE_UPLOAD_DEBUG && console.log(`Encrypting chunk ${chunkNumber}...`);
                const chunkBytes = new Uint8Array(chunkData);
                const encryptedChunk = await this.encryptChunk(chunkBytes, encryptionOptions.password, encryptionOptions.urlSecret);
                chunkData = encryptedChunk;
                FILE_UPLOAD_DEBUG && console.log(`Chunk ${chunkNumber} encrypted successfully, new size: ${chunkData.byteLength} bytes`);
            } catch (error) {
                // SECURITY: Never fall back to unencrypted upload — this would violate
                // the zero-knowledge architecture by sending plaintext to the server.
                console.error(`Chunk ${chunkNumber} encryption failed:`, error);
                throw new Error(`Encryption failed for chunk ${chunkNumber}: ${error.message}. Upload aborted to protect data privacy.`);
            }
        } else if (encryptionOptions.preEncrypted) {
            FILE_UPLOAD_DEBUG && console.log(`Chunk ${chunkNumber} is already pre-encrypted, uploading as-is`);
        } else {
            FILE_UPLOAD_DEBUG && console.log(`No encryption options provided for chunk ${chunkNumber}, uploading unencrypted`);
        }
        
        FILE_UPLOAD_DEBUG && console.log(`Uploading chunk ${chunkNumber} with size: ${chunkData.byteLength} bytes`);

        // Create FormData for chunk upload (same as text uploads)
        const formData = new FormData();
        formData.append('chunk', new Blob([chunkData]));
        formData.append('chunkNumber', chunkNumber);

        const response = await this.fetchWithRetry(
            `/api/upload/chunk/${uploadId}/${chunkNumber}`,
            { method: 'POST', body: formData },
            { chunkLabel: `Chunk ${chunkNumber}` }
        );

        if (!response.ok) {
            const error = await response.json();
            throw new Error(`Chunk ${chunkNumber} upload failed: ${error.message}`);
        }

        const result = await response.json();
        FILE_UPLOAD_DEBUG && console.log(`Chunk ${chunkNumber} uploaded successfully`);
        return result;
    }

    // Encrypt chunk using V3 format (random salt + random IV + 600k iterations)
    async encryptChunk(chunkBytes, password = null, urlSecret = null) {
        try {
            FILE_UPLOAD_DEBUG && console.log('Starting V3 chunk encryption...');

            const chunkArray = chunkBytes instanceof Uint8Array ? chunkBytes : new Uint8Array(chunkBytes);

            // V3: random salt + random IV
            const salt = new Uint8Array(32);
            window.crypto.getRandomValues(salt);
            const iv = new Uint8Array(12);
            window.crypto.getRandomValues(iv);

            const key = await this.generateKeyV3(password, urlSecret, salt);
            FILE_UPLOAD_DEBUG && console.log('V3 key generated, encrypting chunk of size:', chunkArray.length);

            const encryptedData = await window.crypto.subtle.encrypt(
                { name: 'AES-GCM', iv: iv },
                key,
                chunkArray
            );
            FILE_UPLOAD_DEBUG && console.log('Chunk encrypted successfully');

            const encryptedBytes = new Uint8Array(encryptedData);

            // V3 payload: [version:1][salt:32][IV:12][ciphertext]
            const combined = new Uint8Array(1 + salt.length + iv.length + encryptedBytes.length);
            combined[0] = 0x03;
            combined.set(salt, 1);
            combined.set(iv, 1 + salt.length);
            combined.set(encryptedBytes, 1 + salt.length + iv.length);

            FILE_UPLOAD_DEBUG && console.log('V3 combined payload, total size:', combined.length);
            return combined;
        } catch (error) {
            console.error('Encryption error:', error);
            throw new Error('Failed to encrypt chunk: ' + error.message);
        }
    }

    async completeUpload(uploadId) {
        // Get form settings for access code and download token generation
        const passwordCheckbox = document.getElementById('file-password-checkbox');
        const passwordInput = document.getElementById('file-password-input');
        
        const requiresAccessCode = passwordCheckbox?.checked || false;
        
        // Try to get access code from form first, then from stored session
        let accessCode = requiresAccessCode ? passwordInput?.value?.trim() : null;
        if (!accessCode && this.currentUploadSession?.accessCode) {
            accessCode = this.currentUploadSession.accessCode;
            FILE_UPLOAD_DEBUG && console.log('Using stored access code from session');
        }
        
        // Hash the access code on client side before sending to server
        let accessCodeHash = null;
        if (accessCode) {
            FILE_UPLOAD_DEBUG && console.log('Generating client-side access code hash');
            accessCodeHash = await this.generateAccessCodeHash(accessCode);
            FILE_UPLOAD_DEBUG && console.log('Client-side access code hash generated:', accessCodeHash.substring(0, 16) + '...');
        }
        
        // URL secret is NEVER sent to the server — it stays in the fragment for the share link only.
        FILE_UPLOAD_DEBUG && console.log('Form state during completion:', {
            checkboxChecked: passwordCheckbox?.checked,
            inputValue: passwordInput?.value ? passwordInput.value.substring(0, 3) + '***' : null,
            inputValueLength: passwordInput?.value?.length || 0,
            requiresAccessCode,
            accessCode: accessCode ? accessCode.substring(0, 3) + '***' : null,
            accessCodeLength: accessCode?.length || 0
        });
        
        FILE_UPLOAD_DEBUG && console.log('Sending authentication parameters for upload completion:', {
            requiresAccessCode: !!accessCode,
            accessCode: accessCode ? accessCode.substring(0, 3) + '***' : null,
            accessCodeLength: accessCode ? accessCode.length : 0
        });
        
        // Send only accessCodeHash and requiresAccessCode. Never send urlSecret (zero-knowledge).
        const requestBody = {
            accessCodeHash: accessCodeHash || undefined,
            requiresAccessCode
        };
        
        FILE_UPLOAD_DEBUG && console.log('Upload completion request body:', {
            accessCodeHash: accessCodeHash ? accessCodeHash.substring(0, 16) + '...' : null,
            accessCodeHashLength: accessCodeHash ? accessCodeHash.length : 0,
            requiresAccessCode,
            isHashed: !!accessCodeHash
        });
        
        const response = await fetch(`/api/upload/complete/${uploadId}`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(requestBody)
        });

        if (!response.ok) {
            const error = await response.json();
            throw new Error('Failed to complete upload: ' + error.message);
        }

        return await response.json();
    }

    async cancelUpload() {
        if (!this.currentUpload) return;

        try {
            FILE_UPLOAD_DEBUG && console.log('Cancelling upload:', this.currentUpload.uploadId);
            
            await fetch(`/api/upload/${this.currentUpload.uploadId}`, {
                method: 'DELETE'
            });
            
            FILE_UPLOAD_DEBUG && console.log('Upload cancelled');
            this.showMessage(qT('fu.cancelled'));
            
        } catch (error) {
            console.error('Failed to cancel upload:', error);
        } finally {
            this.currentUpload = null;
            this.currentUploadSession = null; // Clear session data
            this.showProgressUI(false);
            this.resetUploadForm();
        }
    }

    updateProgress(uploadedChunks, currentChunk, totalChunks) {
        // Calculate percentage with proper bounds checking and consistent rounding
        const percentageRaw = totalChunks > 0 ? (uploadedChunks / totalChunks) * 100 : 0;
        const percentage = Math.min(100, Math.max(0, Math.round(percentageRaw * 10) / 10)); // Round to 1 decimal
        
        const progressBar = document.getElementById('upload-progress-bar');
        const progressText = document.getElementById('upload-progress-text');
        const progressPercentage = document.getElementById('upload-progress-percentage');

        if (progressBar) {
            progressBar.style.width = `${percentage}%`;
        }

        if (progressText) {
            progressText.textContent = qT('fu.uploading');
        }

        if (progressPercentage) {
            progressPercentage.textContent = `${percentage}%`;
        }
    }

    showProgressUI(show) {
        const progressContainer = document.getElementById('upload-progress-container');
        const uploadControls = document.getElementById('file-upload-controls');

        if (progressContainer) {
            progressContainer.style.display = show ? 'block' : 'none';
        }

        if (uploadControls && show) {
            uploadControls.style.display = 'none';
        }
    }

    showUploadSuccess(result) {
        FILE_UPLOAD_DEBUG && console.log('Upload successful:', result);
        FILE_UPLOAD_DEBUG && console.log('Current upload session:', this.currentUploadSession);
        
        // Hide progress and show success
        this.showProgressUI(false);
        
        // Create URL with secret fragment (V3)
        let finalUrl = result.url;
        let urlFragment = '';
        
        if (this.currentUploadSession && this.currentUploadSession.compatibleSecret) {
            urlFragment = this.currentUploadSession.compatibleSecret;
            const secretType = urlFragment.length >= 40 ? 'Enhanced' : 'Short';
            FILE_UPLOAD_DEBUG && console.log(`Compatible secret for link (${secretType}):`, urlFragment.substring(0, 8) + '...');
        }
        
        if (urlFragment) {
            finalUrl += '#' + urlFragment;
        }
        
        // Show success message using the main success modal
        const originalMetadata = this.currentUploadSession?.originalMetadata || {};
        const secretType = urlFragment?.length >= 40 ? 'Enhanced (256-bit)' : 'Short (128-bit)';
        const isEnhanced = urlFragment?.length >= 40;
        
        // Check if access code was used
        const requiresAccessCode = document.getElementById('file-password-checkbox')?.checked || false;
        const accessCodeUsed = requiresAccessCode && document.getElementById('file-password-input')?.value?.trim();
        
        FILE_UPLOAD_DEBUG && console.log('Upload security summary:', {
            secretType,
            isEnhanced,
            requiresAccessCode,
            accessCodeUsed: !!accessCodeUsed
        });
        
        // Use the main success modal instead of a separate upload-success div
        document.getElementById('share-url').value = finalUrl;
        document.getElementById('clip-id').value = result.clipId;
        
        // Hide clip ID section for file uploads (since they use 10-character IDs with URL secrets)
        const clipIdSection = document.getElementById('clip-id-section');
        if (clipIdSection) {
            clipIdSection.style.display = 'none';
        }
        
        // Generate QR code using an offscreen container, then extract the <img> src.
        // The container is appended to the DOM so qrcode.js can render into it,
        // then removed in a finally block to prevent memory leaks on error.
        try {
            const qrCodeImg = document.getElementById('qr-code');
            if (qrCodeImg && window.QRCode) {
                qrCodeImg.style.display = 'none';

                const tempContainer = document.createElement('div');
                tempContainer.style.position = 'absolute';
                tempContainer.style.left = '-9999px';
                tempContainer.style.top = '-9999px';
                document.body.appendChild(tempContainer);

                try {
                    new QRCode(tempContainer, {
                        text: finalUrl,
                        width: 200,
                        height: 200,
                        colorDark: '#000000',
                        colorLight: '#FFFFFF',
                        correctLevel: QRCode.CorrectLevel.M
                    });

                    setTimeout(() => {
                        try {
                            const generatedImg = tempContainer.querySelector('img');
                            if (generatedImg) {
                                qrCodeImg.src = generatedImg.src;
                                qrCodeImg.style.display = 'block';
                            }
                        } finally {
                            // Always remove the offscreen container to prevent DOM leaks
                            if (tempContainer.parentNode) {
                                document.body.removeChild(tempContainer);
                            }
                        }
                    }, 100);
                } catch (qrError) {
                    // Clean up container if QRCode constructor throws synchronously
                    if (tempContainer.parentNode) {
                        document.body.removeChild(tempContainer);
                    }
                    throw qrError;
                }
            }
        } catch (error) {
            FILE_UPLOAD_DEBUG && console.warn('QR code generation failed:', error);
            this.showToast(qT('js.qr_failed'), 'info');
        }
        
        // Set expiry time with robust error handling
        try {
            const expiresAt = result.expiresAt;
            FILE_UPLOAD_DEBUG && console.log('Debug expiresAt:', { value: expiresAt, type: typeof expiresAt });
            
            if (expiresAt === null || expiresAt === undefined) {
                document.getElementById('expiry-time').textContent = qT('js.no_expiry_set');
                return;
            }
            
            // Handle empty strings or zero values
            if (expiresAt === '' || expiresAt === 0 || expiresAt === '0') {
                document.getElementById('expiry-time').textContent = qT('js.no_expiry');
                return;
            }
            
            // Convert to number for timestamp processing
            let timestamp;
            if (typeof expiresAt === 'string') {
                // Validate string format (should be numeric)
                if (!/^\d+$/.test(expiresAt.trim())) {
                    FILE_UPLOAD_DEBUG && console.warn('Invalid timestamp format:', expiresAt);
                    document.getElementById('expiry-time').textContent = qT('js.bad_date_format');
                    return;
                }
                timestamp = parseInt(expiresAt.trim(), 10);
            } else if (typeof expiresAt === 'number') {
                timestamp = expiresAt;
            } else {
                FILE_UPLOAD_DEBUG && console.warn('Unexpected expiry date type:', typeof expiresAt, expiresAt);
                document.getElementById('expiry-time').textContent = qT('js.bad_date_type');
                return;
            }
            
            // Auto-detect seconds vs milliseconds
            let finalTimestamp = timestamp;
            
            // If timestamp looks like seconds (smaller number), convert to milliseconds
            if (timestamp < 10000000000) { // Less than year 2286 in seconds
                finalTimestamp = timestamp * 1000;
                FILE_UPLOAD_DEBUG && console.log('Converted seconds to milliseconds:', timestamp, '->', finalTimestamp);
            }
            
            // Create and validate Date object
            const expiryDate = new Date(finalTimestamp);
            
            if (!isNaN(expiryDate.getTime())) {
                const formattedDate = expiryDate.toLocaleString(qLocale());
                FILE_UPLOAD_DEBUG && console.log('Successfully formatted date:', formattedDate);
                const expiryElement = document.getElementById('expiry-time');
                if (expiryElement) {
                    expiryElement.textContent = formattedDate;
                }
            } else {
                FILE_UPLOAD_DEBUG && console.warn('Failed to create valid date from timestamp:', finalTimestamp);
                document.getElementById('expiry-time').textContent = qT('js.bad_date');
            }
        } catch (error) {
            console.error('Expiry date error:', error, { expiresAt: result.expiresAt });
            document.getElementById('expiry-time').textContent = qT('js.date_format_err');
        }
        
        // Show the main success modal
        const successModal = document.getElementById('success-modal');
        if (successModal) {
            successModal.classList.remove('hidden');
        }
        
        // File upload success is handled by the main success modal above
        
        // Clear the current upload session
        this.currentUploadSession = null;
    }

    // Update upload progress with consistent bounds checking
    updateUploadProgress(progress) {
        // Ensure progress is within bounds and properly rounded
        const safeProgress = Math.min(100, Math.max(0, Math.round(progress)));
        
        const progressBar = document.getElementById('upload-progress-bar');
        const progressPercentage = document.getElementById('upload-progress-percentage');
        
        if (progressBar) {
            progressBar.style.width = safeProgress + '%';
        }
        
        // Don't update progressText here - it should keep showing "Uploading chunk X/Y"
        // Only update the percentage display element
        if (progressPercentage) {
            progressPercentage.textContent = `${safeProgress}%`;
        }
        
        FILE_UPLOAD_DEBUG && console.log(`Upload progress: ${safeProgress}%`);
    }

    // Remove minimal padding from file data (shared method for both upload and download)
    removeMinimalPadding(paddedData, originalSize = null) {
        if (!originalSize) {
            // If no original size provided, return data as-is
            return paddedData;
        }
        
        if (originalSize > paddedData.length) {
            FILE_UPLOAD_DEBUG && console.warn('Original size larger than padded data, returning padded data');
            return paddedData;
        }
        
        // Extract original data by removing padding
        const originalData = paddedData.slice(0, originalSize);
        const paddingRemoved = paddedData.length - originalSize;
        
        if (paddingRemoved > 0) {
            FILE_UPLOAD_DEBUG && console.log(`Padding removed: ${paddingRemoved} bytes`);
        }
        
        return originalData;
    }

    // Store original metadata for display in success message
    storeOriginalMetadata(filename, size, mimeType) {
        if (!this.currentUploadSession) {
            this.currentUploadSession = {};
        }
        
        this.currentUploadSession.originalMetadata = {
            filename: filename,
            size: size,
            mimeType: mimeType
        };
    }

    resetUploadForm() {
        this.selectedFile = null;
        
        const fileInput = document.getElementById('file-input');
        if (fileInput) {
            fileInput.value = '';
        }

        this.showUploadControls(false);
        
        const fileInfoContainer = document.getElementById('file-info-container');
        if (fileInfoContainer) {
            fileInfoContainer.style.display = 'none';
        }
    }

    showError(message) {
        console.error('', message);
        
        // Show error toast
        const errorToast = document.getElementById('error-toast');
        const errorMessage = document.getElementById('error-message');
        
        if (errorMessage) {
            errorMessage.textContent = window.QopyI18n ? window.QopyI18n.server(message) : message;
        }
        
        if (errorToast) {
            errorToast.classList.remove('hidden');
            
            // Auto-hide after 5 seconds
            setTimeout(() => {
                errorToast.classList.add('hidden');
            }, 5000);
        }
    }

    showMessage(message) {
        FILE_UPLOAD_DEBUG && console.log('', message);
        
        // Show info toast
        const infoToast = document.getElementById('info-toast');
        const infoMessage = document.getElementById('info-message');
        
        if (infoMessage) {
            infoMessage.textContent = window.QopyI18n ? window.QopyI18n.server(message) : message;
        }
        
        if (infoToast) {
            infoToast.classList.remove('hidden');
            
            // Auto-hide after 3 seconds
            setTimeout(() => {
                infoToast.classList.add('hidden');
            }, 3000);
        }
    }

    formatFileSize(bytes) {
        if (bytes === 0) return '0 Bytes';

        const k = 1000;
        const sizes = ['Bytes', 'KB', 'MB', 'GB'];
        const i = Math.floor(Math.log(bytes) / Math.log(k));

        return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
    }

    // Generate access code hash on client side (same as server)
    async generateAccessCodeHash(password, salt) {
        if (!salt) {
            salt = await this._getPbkdf2Salt();
        }
        const encoder = new TextEncoder();
        const keyMaterial = await window.crypto.subtle.importKey(
            'raw',
            encoder.encode(password),
            'PBKDF2',
            false,
            ['deriveBits']
        );

        const derivedBits = await window.crypto.subtle.deriveBits(
            {
                name: 'PBKDF2',
                salt: encoder.encode(salt),
                iterations: 600000,
                hash: 'SHA-512'
            },
            keyMaterial,
            512 // 64 bytes = 512 bits
        );

        return Array.from(new Uint8Array(derivedBits), byte =>
            byte.toString(16).padStart(2, '0')
        ).join('');
    }

    // Fetch PBKDF2 salt from server config (cached)
    async _getPbkdf2Salt() {
        if (this._pbkdf2Salt) return this._pbkdf2Salt;
        try {
            const res = await fetch('/api/config');
            const cfg = await res.json();
            this._pbkdf2Salt = cfg.pbkdf2Salt || 'qopy-access-salt-v1';
        } catch {
            this._pbkdf2Salt = 'qopy-access-salt-v1';
        }
        return this._pbkdf2Salt;
    }

    // Toast Notifications
    showToast(message, type = 'error') {
        // Server API messages are English; show them in the chosen language when known
        if (window.QopyI18n) message = window.QopyI18n.server(message);
        let toastId, messageId;
        
        if (type === 'error') {
            toastId = 'error-toast';
            messageId = 'error-message';
        } else if (type === 'success' || type === 'info') {
            // Use success toast for both success and info messages
            toastId = 'success-toast';
            messageId = 'success-toast-message';
        }
        
        // Hide any existing toasts
        document.querySelectorAll('#error-toast, #info-toast, #success-toast').forEach(toast => {
            toast.classList.add('hidden');
        });
        
        // Show new toast
        const messageElement = document.getElementById(messageId);
        const toastElement = document.getElementById(toastId);
        
        if (messageElement && toastElement) {
            messageElement.textContent = message;
            toastElement.classList.remove('hidden');
            
            // Auto-hide after 3 seconds for success/copy messages, 4 seconds for errors
            const autoHideDelay = (type === 'success' || type === 'info') ? 3000 : 4000;
            setTimeout(() => {
                toastElement.classList.add('hidden');
            }, autoHideDelay);
        } else {
            // Fallback to console if toast elements don't exist
            FILE_UPLOAD_DEBUG && console.log(`Toast (${type}): ${message}`);
        }
    }
}

// File Download Manager (V3 zero-knowledge)
class FileDownloadManager {
    constructor() {
        this.currentDownload = null;
    }

    // Extract secret from URL fragment (short 16-char or enhanced 40+ char; V3 decryption only)
    extractCompatibleSecret() {
        FILE_UPLOAD_DEBUG && console.group('[SECRET EXTRACTION] Analyzing URL Fragment');
        
        try {
            // Read via the shared QopyCrypto cache so the fragment is read/cleared once across
            // both this manager and the text app (script.js); falls back to a direct read.
            const secret = (window.QopyCrypto && typeof window.QopyCrypto.readAndConsumeUrlSecret === 'function')
                ? window.QopyCrypto.readAndConsumeUrlSecret()
                : ((window.location.hash && window.location.hash.length > 1) ? window.location.hash.substring(1) : null);

            if (secret) {
                // Detect type for comprehensive logging
                const isShort = secret.length === 16 && /^[A-Za-z0-9]{16}$/.test(secret);
                const isEnhanced = secret.length >= 40;
                const isUnknown = !isShort && !isEnhanced;
                
                let detectedFormat;
                let expectedSecurity;
                let compatibility;
                
                if (isShort) {
                    detectedFormat = 'SHORT_URL_SECRET';
                    expectedSecurity = '128-bit entropy';
                    compatibility = '16-char secret';
                    FILE_UPLOAD_DEBUG && console.log('Detected short URL secret (16 chars)');
                } else if (isEnhanced) {
                    detectedFormat = 'ENHANCED_PASSPHRASE';
                    expectedSecurity = '256-bit entropy';
                    compatibility = 'Proton Drive style';
                    FILE_UPLOAD_DEBUG && console.log('Detected enhanced passphrase (43+ chars)');
                } else {
                    detectedFormat = 'UNKNOWN_FORMAT';
                    expectedSecurity = 'Unknown';
                    compatibility = 'May not be compatible';
                    FILE_UPLOAD_DEBUG && console.log('Detected unknown secret format');
                }
                
                FILE_UPLOAD_DEBUG && console.log('Secret extraction completed:', {
                    detectedFormat,
                    secretLength: secret.length,
                    expectedSecurity,
                    compatibility,
                    willUseParams: {
                        format: 'V3 (random salt + random IV + 600k iterations)'
                    }
                });
                
                FILE_UPLOAD_DEBUG && console.groupEnd();
                return secret;
            } else {
                FILE_UPLOAD_DEBUG && console.log('No URL fragment found - secret required for decryption');
                FILE_UPLOAD_DEBUG && console.groupEnd();
                return null;
            }
        } catch (error) {
            console.error('Secret extraction error:', error.message);
            FILE_UPLOAD_DEBUG && console.groupEnd();
            throw error;
        }
    }

    async downloadFile(clipId, filename) {
        const downloadStartTime = performance.now();
        FILE_UPLOAD_DEBUG && console.group('[DOWNLOAD] Starting V3 Zero-Knowledge Download');
        
        try {
            // Extract compatible secret from current URL (never sent to server)
            const compatibleSecret = this.extractCompatibleSecret();
            const password = this.getPasswordFromUser();
            
            const secretType = compatibleSecret?.length >= 40 ? 'Enhanced' : compatibleSecret?.length === 16 ? 'Short' : 'Unknown';
            
            FILE_UPLOAD_DEBUG && console.log('Download authentication analysis:', { 
                hasCompatibleSecret: !!compatibleSecret, 
                hasPassword: !!password,
                secretLength: compatibleSecret ? compatibleSecret.length : 0,
                passwordLength: password ? password.length : 0,
                secretType,
                authenticationMode: password && compatibleSecret ? 'DUAL_AUTH' : compatibleSecret ? 'SECRET_ONLY' : 'NO_AUTH'
            });
            
            if (!compatibleSecret) {
                throw new Error('No compatible secret found in URL - required for zero-knowledge decryption');
            }
            
            // Zero-knowledge: send only PBKDF2-SHA-512 hash of access code, never plaintext or URL secret
            const requestBody = {};
            if (password) {
                requestBody.accessCode = await this._generateAccessCodeHashForDownload(password);
            }
            
            FILE_UPLOAD_DEBUG && console.log('Requesting encrypted file from server (POST /api/file, hash-only auth)...');
            const downloadRequestStart = performance.now();
            
            const downloadResponse = await fetch(`/api/file/${clipId}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(requestBody)
            });
            
            const downloadRequestTime = performance.now() - downloadRequestStart;
            
            if (!downloadResponse.ok) {
                console.error('Server download request failed:', {
                    status: downloadResponse.status,
                    statusText: downloadResponse.statusText,
                    clipId,
                    requestTime: downloadRequestTime.toFixed(2) + 'ms'
                });
                throw new Error('Download failed: ' + downloadResponse.statusText);
            }
            
            const encryptedData = await downloadResponse.arrayBuffer();
            const downloadDataTime = performance.now() - downloadRequestStart;
            
            FILE_UPLOAD_DEBUG && console.log('Encrypted file downloaded successfully:', {
                encryptedSize: encryptedData.byteLength,
                encryptedSizeFormatted: this.formatFileSize(encryptedData.byteLength),
                downloadTime: downloadDataTime.toFixed(2) + 'ms',
                requestTime: downloadRequestTime.toFixed(2) + 'ms'
            });
            
            // V3 format only: decrypt
            const encryptedBytes = new Uint8Array(encryptedData);
            FILE_UPLOAD_DEBUG && console.log(`Starting decryption for ${secretType} format...`);
            const decryptionStart = performance.now();

            let decryptionKey, iv, ciphertext;

            if (encryptedBytes[0] === 0x03 && encryptedBytes.length >= 45 + 16) {
                // V3 format: [version:1][salt:32][IV:12][ciphertext]
                FILE_UPLOAD_DEBUG && console.log('Detected V3 encryption format');
                const fileSalt = encryptedBytes.slice(1, 33);
                iv = encryptedBytes.slice(33, 45);
                ciphertext = encryptedBytes.slice(45);
                decryptionKey = await this.generateKeyV3(password, compatibleSecret, fileSalt);
            } else {
                throw new Error('Unsupported encryption format (legacy V1/V2 no longer supported)');
            }

            const keyGenTime = performance.now() - decryptionStart;

            FILE_UPLOAD_DEBUG && console.log('Decryption keys prepared:', {
                secretType,
                keyGenerationTime: keyGenTime.toFixed(2) + 'ms',
                ivLength: iv.length
            });

            // Decrypt the file
            FILE_UPLOAD_DEBUG && console.log('Decrypting file data...');
            const fileDecryptionStart = performance.now();

            const decryptedData = await window.crypto.subtle.decrypt(
                { name: 'AES-GCM', iv: iv },
                decryptionKey,
                ciphertext
            );
            
            const fileDecryptionTime = performance.now() - fileDecryptionStart;
            
            FILE_UPLOAD_DEBUG && console.log('File decryption completed:', {
                encryptedSize: encryptedData.byteLength,
                decryptedSize: decryptedData.byteLength,
                decryptionOverhead: encryptedData.byteLength - decryptedData.byteLength,
                decryptionTime: fileDecryptionTime.toFixed(2) + 'ms'
            });
            
            // Extract metadata from decrypted file (compatible version)
            FILE_UPLOAD_DEBUG && console.log('Extracting embedded metadata...');
            const metadataStart = performance.now();
            const { fileData, metadata } = await this.extractCompatibleMetadata(new Uint8Array(decryptedData), compatibleSecret);
            const metadataTime = performance.now() - metadataStart;
            
            FILE_UPLOAD_DEBUG && console.log('Metadata extraction completed:', {
                originalFilename: metadata?.filename,
                originalSize: metadata?.size,
                originalSizeFormatted: metadata?.size ? this.formatFileSize(metadata.size) : 'Unknown',
                mimeType: metadata?.mimeType,
                version: metadata?.version,
                paddingRemoved: decryptedData.byteLength - fileData.length,
                metadataTime: metadataTime.toFixed(2) + 'ms'
            });
            
            // Create blob with correct MIME type from metadata
            FILE_UPLOAD_DEBUG && console.log('Creating download blob...');
            const blobStart = performance.now();
            
            const blob = new Blob([fileData], { type: metadata?.mimeType || 'application/octet-stream' });
            
            const blobTime = performance.now() - blobStart;
            
            FILE_UPLOAD_DEBUG && console.log('Download blob created:', {
                blobSize: blob.size,
                blobSizeFormatted: this.formatFileSize(blob.size),
                mimeType: blob.type,
                blobCreationTime: blobTime.toFixed(2) + 'ms'
            });
            
            // Create download link and trigger download
            FILE_UPLOAD_DEBUG && console.log('Triggering browser download...');
            const triggerStart = performance.now();
            
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = metadata?.filename || filename || 'download';
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
            
            const triggerTime = performance.now() - triggerStart;
            const totalDownloadTime = performance.now() - downloadStartTime;
            
            FILE_UPLOAD_DEBUG && console.log('Download process completed successfully:', {
                finalFilename: metadata?.filename || filename || 'download',
                finalSize: fileData.length,
                finalSizeFormatted: this.formatFileSize(fileData.length),
                performance: {
                    tokenTime: tokenTime.toFixed(2) + 'ms',
                    downloadTime: downloadDataTime.toFixed(2) + 'ms',
                    keyGenTime: keyGenTime.toFixed(2) + 'ms',
                    decryptionTime: fileDecryptionTime.toFixed(2) + 'ms',
                    metadataTime: metadataTime.toFixed(2) + 'ms',
                    blobTime: blobTime.toFixed(2) + 'ms',
                    triggerTime: triggerTime.toFixed(2) + 'ms',
                    totalTime: totalDownloadTime.toFixed(2) + 'ms'
                }
            });
            
            // Show success message
            this.showDownloadSuccess(metadata, secretType);
            
            FILE_UPLOAD_DEBUG && console.groupEnd();
            
        } catch (error) {
            const totalTime = performance.now() - downloadStartTime;
            console.error('Compatible download failed:', {
                error: error.message,
                clipId,
                requestedFilename: filename,
                totalTime: totalTime.toFixed(2) + 'ms',
                stack: error.stack
            });
            FILE_UPLOAD_DEBUG && console.groupEnd();
            this.showDownloadError(error.message);
        }
    }

    // Extract metadata with comprehensive logging
    async extractCompatibleMetadata(fileWithMetadata, compatibleSecret) {
        const startTime = performance.now();
        FILE_UPLOAD_DEBUG && console.group('[METADATA EXTRACTION] Decrypting Embedded Metadata');
        
        try {
            if (fileWithMetadata.length < 4) {
                throw new Error(`File too small to contain metadata: ${fileWithMetadata.length} bytes`);
            }
            
            // Read metadata length (first 4 bytes)
            FILE_UPLOAD_DEBUG && console.log('Reading metadata length header...');
            const metadataLengthBytes = fileWithMetadata.slice(0, 4);
            const metadataLength = new DataView(metadataLengthBytes.buffer).getUint32(0, true);
            
            FILE_UPLOAD_DEBUG && console.log('Metadata length analysis:', {
                lengthHeaderBytes: Array.from(metadataLengthBytes),
                metadataLength,
                metadataLengthFormatted: this.formatFileSize(metadataLength),
                remainingFileSize: fileWithMetadata.length - 4,
                isValidLength: metadataLength > 0 && metadataLength <= fileWithMetadata.length - 4
            });
            
            if (metadataLength <= 0 || metadataLength > fileWithMetadata.length - 4) {
                throw new Error(`Invalid metadata length: ${metadataLength} bytes (file size: ${fileWithMetadata.length})`);
            }
            
            // Extract encrypted metadata and file data
            FILE_UPLOAD_DEBUG && console.log('Extracting metadata and file data sections...');
            const encryptedMetadata = fileWithMetadata.slice(4, 4 + metadataLength);
            const fileData = fileWithMetadata.slice(4 + metadataLength);
            
            FILE_UPLOAD_DEBUG && console.log('Data sections extracted:', {
                encryptedMetadataSize: encryptedMetadata.length,
                fileDataSize: fileData.length,
                totalReconstructed: 4 + encryptedMetadata.length + fileData.length,
                matchesOriginal: (4 + encryptedMetadata.length + fileData.length) === fileWithMetadata.length
            });
            
            // Detect V3 metadata format and decrypt accordingly
            FILE_UPLOAD_DEBUG && console.log('Decrypting metadata...');
            const keyGenStart = performance.now();
            let metadataKey, metadataIV, metadataCiphertext;

            if (encryptedMetadata[0] === 0x03 && encryptedMetadata.length >= 45 + 16) {
                // V3 metadata: [version:1][salt:32][IV:12][ciphertext]
                FILE_UPLOAD_DEBUG && console.log('Detected V3 metadata format');
                const metaSalt = encryptedMetadata.slice(1, 33);
                metadataIV = encryptedMetadata.slice(33, 45);
                metadataCiphertext = encryptedMetadata.slice(45);
                metadataKey = await this.generateKeyV3(null, compatibleSecret, metaSalt);
            } else {
                throw new Error('Unsupported encryption format (legacy V1/V2 no longer supported)');
            }
            const keyGenTime = performance.now() - keyGenStart;

            FILE_UPLOAD_DEBUG && console.log('Metadata decryption keys generated:', {
                keyGenerationTime: keyGenTime.toFixed(2) + 'ms',
                ivLength: metadataIV.length
            });

            const decryptionStart = performance.now();
            const decryptedMetadataBuffer = await window.crypto.subtle.decrypt(
                { name: 'AES-GCM', iv: metadataIV },
                metadataKey,
                metadataCiphertext
            );
            const decryptionTime = performance.now() - decryptionStart;
            
            FILE_UPLOAD_DEBUG && console.log('Metadata decryption completed:', {
                encryptedSize: encryptedMetadata.length,
                decryptedSize: decryptedMetadataBuffer.byteLength,
                decryptionTime: decryptionTime.toFixed(2) + 'ms'
            });
            
            const metadataJson = new TextDecoder().decode(decryptedMetadataBuffer);
            const metadata = JSON.parse(metadataJson);
            
            FILE_UPLOAD_DEBUG && console.log('Metadata parsing completed:', {
                jsonLength: metadataJson.length,
                jsonPreview: metadataJson.substring(0, 100) + '...',
                parsedMetadata: metadata
            });
            
            // Remove padding if present
            FILE_UPLOAD_DEBUG && console.log('Removing padding from file data...');
            const paddingStart = performance.now();
            const finalFileData = this.removeMinimalPadding(fileData, metadata.size);
            const paddingTime = performance.now() - paddingStart;
            
            const paddingRemoved = fileData.length - finalFileData.length;
            
            FILE_UPLOAD_DEBUG && console.log('Padding removal completed:', {
                originalFileDataSize: fileData.length,
                finalFileDataSize: finalFileData.length,
                paddingRemoved,
                paddingTime: paddingTime.toFixed(2) + 'ms',
                paddingWasPresent: paddingRemoved > 0
            });
            
            const totalTime = performance.now() - startTime;
            
            FILE_UPLOAD_DEBUG && console.log('Compatible metadata extraction successful:', {
                metadata: {
                    filename: metadata.filename,
                    size: metadata.size,
                    mimeType: metadata.mimeType,
                    version: metadata.version,
                    timestamp: new Date(metadata.timestamp).toISOString()
                },
                performance: {
                    keyGenTime: keyGenTime.toFixed(2) + 'ms',
                    decryptionTime: decryptionTime.toFixed(2) + 'ms',
                    paddingTime: paddingTime.toFixed(2) + 'ms',
                    totalTime: totalTime.toFixed(2) + 'ms'
                }
            });
            
            FILE_UPLOAD_DEBUG && console.groupEnd();
            return { fileData: finalFileData, metadata };
            
        } catch (error) {
            const totalTime = performance.now() - startTime;
            console.error('Compatible metadata extraction failed:', {
                error: error.message,
                fileSize: fileWithMetadata.length,
                secretLength: compatibleSecret ? compatibleSecret.length : 0,
                totalTime: totalTime.toFixed(2) + 'ms',
                stack: error.stack
            });
            FILE_UPLOAD_DEBUG && console.groupEnd();
            
            // Return file as-is if metadata extraction fails
            FILE_UPLOAD_DEBUG && console.log('Falling back to raw file data without metadata');
            return { fileData: fileWithMetadata, metadata: null };
        }
    }

    // Generate download token with logging
    async generateDownloadToken(clipId, password = null, compatibleSecret = null) {
        const startTime = performance.now();
        FILE_UPLOAD_DEBUG && console.group('[TOKEN] Generating Download Authentication Token');
        
        try {
            
            const encoder = new TextEncoder();
            const tokenData = `enhanced:${clipId}:${password || ''}:${compatibleSecret || ''}`;
            
            FILE_UPLOAD_DEBUG && console.log('Token data assembly:', {
                tokenDataLength: tokenData.length,
                tokenDataPreview: tokenData.substring(0, 50) + '...',
                algorithm: 'Compatible (deterministic)'
            });
            
            const hashStart = performance.now();
            const hashBuffer = await crypto.subtle.digest('SHA-256', encoder.encode(tokenData));
            const hashTime = performance.now() - hashStart;
            
            const hashArray = new Uint8Array(hashBuffer);
            const hashHex = Array.from(hashArray).map(b => b.toString(16).padStart(2, '0')).join('');
            const finalToken = hashHex.substring(0, 32); // 32 character token
            
            const totalTime = performance.now() - startTime;
            
            FILE_UPLOAD_DEBUG && console.log('Download token generated successfully:', {
                fullHashLength: hashHex.length,
                tokenLength: finalToken.length,
                tokenPreview: finalToken.substring(0, 8) + '...',
                performance: {
                    hashTime: hashTime.toFixed(2) + 'ms',
                    totalTime: totalTime.toFixed(2) + 'ms'
                }
            });
            
            FILE_UPLOAD_DEBUG && console.groupEnd();
            return finalToken;
            
        } catch (error) {
            const totalTime = performance.now() - startTime;
            console.error('Token generation failed:', {
                error: error.message,
                clipId,
                totalTime: totalTime.toFixed(2) + 'ms'
            });
            FILE_UPLOAD_DEBUG && console.groupEnd();
            throw error;
        }
    }

    // V3 key derivation: per-clip random salt, 600k iterations
    async generateKeyV3(password, urlSecret, saltBytes) {
        // Single source of truth: delegate to the shared QopyCrypto implementation
        // (identical V3 KDF — PBKDF2 600k / SHA-256 → AES-256-GCM key).
        return window.QopyCrypto.generateKeyV3(password, urlSecret, saltBytes);
    }

    // Show download success message
    showDownloadSuccess(metadata, secretType) {
        FILE_UPLOAD_DEBUG && console.log('V3 zero-knowledge download successful!');
        
        let successDiv = document.getElementById('download-success');
        if (!successDiv) {
            successDiv = document.createElement('div');
            successDiv.id = 'download-success';
            successDiv.style.cssText = `
                position: fixed;
                top: 20px;
                right: 20px;
                background: #4CAF50;
                color: white;
                padding: 15px;
                border-radius: 5px;
                box-shadow: 0 2px 10px rgba(0,0,0,0.2);
                z-index: 1000;
                max-width: min(400px, calc(100vw - 24px));
            `;
            document.body.appendChild(successDiv);
        }
        
        // Built with textContent: filename and type come from the (untrusted) uploader
        successDiv.replaceChildren();
        const heading = document.createElement('h4');
        heading.textContent = qT('fu.dl.title');
        successDiv.appendChild(heading);
        const unknown = qT('fu.dl.unknown');
        [
            [qT('fu.dl.file'), metadata?.filename || unknown],
            [qT('fu.dl.size'), metadata?.size ? this.formatFileSize(metadata.size) : unknown],
            [qT('fu.dl.type'), metadata?.mimeType || unknown],
            [qT('fu.dl.security'), qT('fu.dl.verified', { type: secretType })],
            [qT('fu.dl.version'), metadata?.version || 'v3']
        ].forEach(([label, value]) => {
            const p = document.createElement('p');
            const strong = document.createElement('strong');
            strong.textContent = label + ' ';
            p.appendChild(strong);
            p.appendChild(document.createTextNode(value));
            successDiv.appendChild(p);
        });
        
        // Auto-hide after 5 seconds
        setTimeout(() => {
            if (successDiv.parentNode) {
                successDiv.parentNode.removeChild(successDiv);
            }
        }, 5000);
    }



    // Get password from user input (if available)
    getPasswordFromUser() {
        const passwordInput = document.getElementById('retrieve-password-input');
        return passwordInput ? passwordInput.value.trim() : null;
    }

    // Generate access code hash for download auth (zero-knowledge: only hash sent to server)
    async _getPbkdf2SaltForDownload() {
        if (this._pbkdf2Salt) return this._pbkdf2Salt;
        try {
            const res = await fetch('/api/config');
            const cfg = await res.json();
            this._pbkdf2Salt = cfg.pbkdf2Salt || 'qopy-access-salt-v1';
        } catch {
            this._pbkdf2Salt = 'qopy-access-salt-v1';
        }
        return this._pbkdf2Salt;
    }

    async _generateAccessCodeHashForDownload(password) {
        const salt = await this._getPbkdf2SaltForDownload();
        const encoder = new TextEncoder();
        const keyMaterial = await window.crypto.subtle.importKey(
            'raw',
            encoder.encode(password),
            'PBKDF2',
            false,
            ['deriveBits']
        );
        const derivedBits = await window.crypto.subtle.deriveBits(
            { name: 'PBKDF2', salt: encoder.encode(salt), iterations: 600000, hash: 'SHA-512' },
            keyMaterial,
            512
        );
        return Array.from(new Uint8Array(derivedBits), b => b.toString(16).padStart(2, '0')).join('');
    }

    // Format file size helper method
    formatFileSize(bytes) {
        if (bytes === 0) return '0 Bytes';

        const k = 1000;
        const sizes = ['Bytes', 'KB', 'MB', 'GB'];
        const i = Math.floor(Math.log(bytes) / Math.log(k));

        return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
    }

    // Show download error message
    showDownloadError(errorMessage) {
        console.error('Enhanced download failed:', errorMessage);
        
        // Create or update error message
        let errorDiv = document.getElementById('download-error');
        if (!errorDiv) {
            errorDiv = document.createElement('div');
            errorDiv.id = 'download-error';
            errorDiv.style.cssText = `
                position: fixed;
                top: 20px;
                right: 20px;
                background: #f44336;
                color: white;
                padding: 15px;
                border-radius: 5px;
                box-shadow: 0 2px 10px rgba(0,0,0,0.2);
                z-index: 1000;
                max-width: min(400px, calc(100vw - 24px));
            `;
            document.body.appendChild(errorDiv);
        }
        
        errorDiv.innerHTML = `
            <h4>Enhanced Download Failed</h4>
            <p>${errorMessage}</p>
            <p><small>Please check your link and try again.</small></p>
        `;
        
        // Auto-hide after 8 seconds
        setTimeout(() => {
            if (errorDiv.parentNode) {
                errorDiv.parentNode.removeChild(errorDiv);
            }
        }, 8000);
    }
}

// Initialize when DOM is loaded
let fileUploadManager;
let fileDownloadManager;

document.addEventListener('DOMContentLoaded', () => {
    fileUploadManager = new FileUploadManager();
    fileDownloadManager = new FileDownloadManager();
    
    FILE_UPLOAD_DEBUG && console.log('File upload/download managers initialized');
}); 