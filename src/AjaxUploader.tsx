/* eslint react/no-is-mounted:0,react/sort-comp:0,react/prop-types:0 */
import { pickAttrs } from '@rc-component/util';
import { clsx } from 'clsx';
import React, { Component } from 'react';
import attrAccept from './attr-accept';
import type {
  AcceptConfig,
  BeforeUploadFileType,
  RcFile,
  UploadProgressEvent,
  UploadProps,
  UploadRequestError,
} from './interface';
import defaultRequest from './request';
import traverseFileTree from './traverseFileTree';
import getUid from './uid';

interface ParsedFileInfo {
  origin: RcFile;
  action: string;
  data: Record<string, unknown>;
  parsedFile: RcFile;
}

function reportException(error: unknown) {
  if (typeof window.reportError === 'function') {
    window.reportError(error);
  } else {
    console.error(error);
  }
}

class AjaxUploader extends Component<UploadProps> {
  state = { uid: getUid() };

  reqs: Record<string, { abort: () => void }> = {};

  private fileInput: HTMLInputElement;

  private _isMounted: boolean;

  private filterFile = (file: RcFile | File, force = false) => {
    const { accept, directory } = this.props;

    let filterFn: Exclude<AcceptConfig['filter'], 'native'>;
    let acceptFormat: string | undefined;

    if (typeof accept === 'string') {
      acceptFormat = accept;
    } else {
      const { filter, format } = accept || {};

      acceptFormat = format;
      if (filter === 'native') {
        filterFn = () => true;
      } else {
        filterFn = filter;
      }
    }

    const mergedFilter =
      filterFn ||
      (directory || force
        ? (currentFile: RcFile) => attrAccept(currentFile, acceptFormat)
        : () => true);
    return mergedFilter(file as RcFile);
  };

  onChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const { files } = e.target;
    const acceptedFiles = [...files].filter(file => this.filterFile(file));
    this.uploadFiles(acceptedFiles);
    this.reset();
  };

  openFileDialog() {
    if (!this.props.disabled) {
      this.fileInput?.click();
    }
  }

  onClick = (event: React.MouseEvent<HTMLDivElement> | React.KeyboardEvent<HTMLDivElement>) => {
    const el = this.fileInput;
    if (!el) {
      return;
    }

    const target = event.target as HTMLElement;
    const { onClick } = this.props;

    if (target && target.tagName === 'BUTTON') {
      const parent = el.parentNode as HTMLInputElement;
      parent.focus();
      target.blur();
    }
    this.openFileDialog();
    if (onClick) {
      onClick(event);
    }
  };

  onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Enter') {
      this.onClick(e);
    }
  };

  onDataTransferFiles = async (dataTransfer: DataTransfer, existFileCallback?: () => void) => {
    const { multiple, directory } = this.props;

    const items: DataTransferItem[] = [...(dataTransfer.items || [])];
    let files: File[] = [...(dataTransfer.files || [])];

    if (files.length > 0 || items.some(item => item.kind === 'file')) {
      existFileCallback?.();
    }

    if (directory) {
      files = await traverseFileTree(Array.prototype.slice.call(items), this.filterFile);
      this.uploadFiles(files);
    } else {
      let acceptFiles = [...files].filter(file => this.filterFile(file, true));

      if (multiple === false) {
        acceptFiles = files.slice(0, 1);
      }

      this.uploadFiles(acceptFiles);
    }
  };

  onFilePaste = async (e: ClipboardEvent) => {
    const { pastable } = this.props;

    if (!pastable) {
      return;
    }

    if (e.type === 'paste') {
      const clipboardData = (e as ClipboardEvent).clipboardData;
      return this.onDataTransferFiles(clipboardData, () => {
        e.preventDefault();
      });
    }
  };

  onFileDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
  };

  onFileDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();

    if (e.type === 'drop') {
      const dataTransfer = (e as React.DragEvent<HTMLDivElement>).dataTransfer;

      return this.onDataTransferFiles(dataTransfer);
    }
  };

  componentDidMount() {
    this._isMounted = true;

    const { pastable } = this.props;

    if (pastable) {
      document.addEventListener('paste', this.onFilePaste);
    }
  }

  componentWillUnmount() {
    this._isMounted = false;
    this.abort();
    document.removeEventListener('paste', this.onFilePaste);
  }

  componentDidUpdate(prevProps: UploadProps) {
    const { pastable } = this.props;

    if (pastable && !prevProps.pastable) {
      document.addEventListener('paste', this.onFilePaste);
    } else if (!pastable && prevProps.pastable) {
      document.removeEventListener('paste', this.onFilePaste);
    }
  }

  uploadFiles = (files: File[]) => {
    const originFiles = [...files] as RcFile[];
    const postFiles = originFiles.map((file: RcFile & { uid?: string }) => {
      // eslint-disable-next-line no-param-reassign
      file.uid = getUid();
      return this.processFile(file, originFiles);
    });

    // Batch upload files
    Promise.all(postFiles).then(fileList => {
      const { onBatchStart } = this.props;

      onBatchStart?.(fileList.map(({ origin, parsedFile }) => ({ file: origin, parsedFile })));

      fileList
        .filter(file => file.parsedFile !== null)
        .forEach(file => {
          this.post(file);
        });
    });
  };

  /**
   * Process file before upload. When all the file is ready, we start upload.
   */
  processFile = async (file: RcFile, fileList: RcFile[]): Promise<ParsedFileInfo> => {
    const { beforeUpload } = this.props;

    let transformedFile: BeforeUploadFileType | void = file;
    if (beforeUpload) {
      try {
        transformedFile = await beforeUpload(file, fileList);
      } catch (e) {
        // Rejection will also trade as false
        transformedFile = false;
      }
      if (transformedFile === false) {
        return {
          origin: file,
          parsedFile: null,
          action: null,
          data: null,
        };
      }
    }

    // Get latest action
    const { action } = this.props;
    let mergedAction: string;
    if (typeof action === 'function') {
      mergedAction = await action(file);
    } else {
      mergedAction = action;
    }

    // Get latest data
    const { data } = this.props;
    let mergedData: Record<string, unknown>;
    if (typeof data === 'function') {
      mergedData = await data(file);
    } else {
      mergedData = data;
    }

    const parsedData =
      // string type is from legacy `transformFile`.
      // Not sure if this will work since no related test case works with it
      (typeof transformedFile === 'object' || typeof transformedFile === 'string') &&
      transformedFile
        ? transformedFile
        : file;

    let parsedFile: File;
    if (parsedData instanceof File) {
      parsedFile = parsedData;
    } else {
      parsedFile = new File([parsedData], file.name, { type: file.type });
    }

    const mergedParsedFile: RcFile = parsedFile as RcFile;
    mergedParsedFile.uid = file.uid;

    return {
      origin: file,
      data: mergedData,
      parsedFile: mergedParsedFile,
      action: mergedAction,
    };
  };

  post(file: ParsedFileInfo) {
    if (!this._isMounted) {
      return;
    }

    try {
      this.startRequest(file);
    } catch (error) {
      // One file's callback or abort error must not interrupt the rest of the batch.
      reportException(error);
    }
  }

  private startRequest({ data, origin, action, parsedFile }: ParsedFileInfo) {
    const { onStart, customRequest, name, headers, withCredentials, method } = this.props;

    const { uid } = origin;

    const request = customRequest || defaultRequest;

    // A progress callback can cancel the upload before the adapter returns its handle.
    let cancelled = false;
    const pending = {
      abort: () => {
        cancelled = true;
      },
    };
    const isCurrent = () => this.reqs[uid] === pending;
    let settled = false;
    let notificationErrors: unknown[] | undefined = [];
    const notify = (callback: () => void) => {
      try {
        callback();
      } catch (error) {
        // The adapter may handle this exception and still return a live request.
        notificationErrors?.push(error);
        throw error;
      }
    };

    const requestOption = {
      action,
      filename: name,
      data,
      file: parsedFile,
      headers,
      withCredentials,
      method: method || 'post',
      onProgress: (e: UploadProgressEvent) => {
        if (isCurrent()) {
          notify(() => this.props.onProgress?.(e, parsedFile));
        }
      },
      onSuccess: (ret: any, xhr: XMLHttpRequest) => {
        settled = true;
        if (isCurrent()) {
          delete this.reqs[uid];
          this.props.onSuccess?.(ret, parsedFile, xhr);
        }
      },
      onError: (err: UploadRequestError, ret: any) => {
        settled = true;
        if (isCurrent()) {
          delete this.reqs[uid];
          this.props.onError?.(err, ret, parsedFile);
        }
      },
    };

    let handle: ReturnType<typeof request>;
    this.reqs[uid] = pending;
    try {
      notify(() => onStart(origin));
      if (!isCurrent()) {
        return;
      }
      handle = request(requestOption, { defaultRequest });
    } catch (error) {
      if (!isCurrent()) {
        throw error;
      }
      if (notificationErrors.includes(error)) {
        delete this.reqs[uid];
        throw error;
      }
      requestOption.onError(error instanceof Error ? error : new Error(String(error)), undefined);
      return;
    } finally {
      notificationErrors = undefined;
    }
    if (!settled && handle && handle.abort) {
      pending.abort = () => {
        try {
          handle.abort();
        } catch (error) {
          if (!this._isMounted) {
            reportException(error);
            return;
          }
          // The transfer may still be running. Keep the handle available for another abort.
          if (!settled) {
            this.reqs[uid] ??= pending;
          }
          throw error;
        }
      };
      if (cancelled) {
        pending.abort();
      }
    }
  }

  retry = (originFile: RcFile) => {
    const { uid } = originFile;
    if (this.reqs[uid]) {
      return;
    }
    this.processFile(originFile, [originFile])
      .then(fileInfo => {
        if (this.reqs[uid]) {
          return;
        }
        if (fileInfo.parsedFile) {
          this.post(fileInfo);
        }
      })
      .catch(() => {});
  };

  reset() {
    this.setState({
      uid: getUid(),
    });
  }

  abort(file?: any) {
    const { reqs } = this;
    const uids = file ? [file.uid || file] : Object.keys(reqs);
    uids.forEach(uid => {
      const pending = reqs[uid];
      delete reqs[uid];
      pending?.abort?.();
    });
  }

  saveFileInput = (node: HTMLInputElement) => {
    this.fileInput = node;
  };

  render() {
    const {
      component: Tag,
      prefixCls,
      className,
      classNames = {},
      disabled,
      id,
      name,
      style,
      styles = {},
      multiple,
      accept,
      capture,
      children,
      directory,
      openFileDialogOnClick,
      onMouseEnter,
      onMouseLeave,
      hasControlInside,
      ...otherProps
    } = this.props;

    // Extract accept format for input element
    const acceptFormat = typeof accept === 'string' ? accept : accept?.format;
    const cls = clsx(prefixCls, { [`${prefixCls}-disabled`]: disabled, [className]: className });
    // because input don't have directory/webkitdirectory type declaration
    const dirProps: any = directory
      ? { directory: 'directory', webkitdirectory: 'webkitdirectory' }
      : {};
    const isInteractive = openFileDialogOnClick && !hasControlInside;
    const events = disabled
      ? {}
      : {
          onClick: openFileDialogOnClick ? this.onClick : () => {},
          onKeyDown: openFileDialogOnClick ? this.onKeyDown : () => {},
          onMouseEnter,
          onMouseLeave,
          onDrop: this.onFileDrop,
          onDragOver: this.onFileDragOver,
          tabIndex: isInteractive ? '0' : undefined,
        };
    return (
      <Tag {...events} className={cls} role={isInteractive ? 'button' : undefined} style={style}>
        <input
          {...pickAttrs(otherProps, { aria: true, data: true })}
          id={id}
          /**
           * https://github.com/ant-design/ant-design/issues/50643,
           * https://github.com/react-component/upload/pull/575#issuecomment-2320646552
           */
          name={name}
          disabled={disabled}
          type="file"
          ref={this.saveFileInput}
          onClick={e => e.stopPropagation()} // https://github.com/ant-design/ant-design/issues/19948
          key={this.state.uid}
          style={{ display: 'none', ...styles.input }}
          className={classNames.input}
          accept={acceptFormat}
          {...dirProps}
          multiple={multiple}
          onChange={this.onChange}
          {...(capture != null ? { capture } : {})}
        />
        {children}
      </Tag>
    );
  }
}

export default AjaxUploader;
