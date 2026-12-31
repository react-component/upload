import { resetWarned } from '@rc-component/util';
import { fireEvent, render, waitFor } from '@testing-library/react';
import React from 'react';
import sinon from 'sinon';
import { format } from 'util';
import Upload, { type UploadProps } from '../src';

const sleep = (timeout = 500) => new Promise(resolve => setTimeout(resolve, timeout));

function Item(name) {
  this.name = name;
  this.toString = () => this.name;
}

const makeFileSystemEntry = item => {
  const isDirectory = Array.isArray(item.children);
  const ret = {
    isDirectory,
    isFile: !isDirectory,
    file: handle => {
      handle(new Item(item.name));
    },
    createReader: () => {
      let first = true;
      return {
        readEntries(handle) {
          if (!first) {
            return handle([]);
          }

          first = false;
          return handle(item.children.map(makeFileSystemEntry));
        },
      };
    },
  };
  return ret;
};

const makeFileSystemEntryAsync = item => {
  const isDirectory = Array.isArray(item.children);
  const ret = {
    isDirectory,
    isFile: !isDirectory,
    file: handle => {
      handle(new Item(item.name));
    },
    createReader: () => {
      let first = true;
      return {
        async readEntries(handle, error) {
          await sleep(100);

          if (!first) {
            return handle([]);
          }

          if (item.error && first) {
            return error && error(new Error('read file error'));
          }

          first = false;
          return handle(item.children.map(makeFileSystemEntryAsync));
        },
      };
    },
  };
  return ret;
};

const makeDataTransferItem = item => {
  return {
    webkitGetAsEntry: () => makeFileSystemEntry(item),
  };
};

const makeDataTransferItemAsync = item => {
  return {
    webkitGetAsEntry: () => makeFileSystemEntryAsync(item),
  };
};

describe('uploader', () => {
  let requests;
  let xhr;
  let errorMock;

  beforeEach(() => {
    xhr = sinon.useFakeXMLHttpRequest();
    requests = [];
    xhr.onCreate = req => requests.push(req);

    const originalConsoleError = global.console.error;
    errorMock = jest.spyOn(global.console, 'error');
    errorMock.mockImplementation((message, ...otherParams) => {
      originalConsoleError(message, ...otherParams);
      throw new Error(format(message, ...otherParams));
    });
  });

  afterEach(() => {
    xhr.restore();
    errorMock.mockRestore();
  });

  describe('ajax uploader', () => {
    if (typeof FormData === 'undefined') {
      return;
    }

    let uploader: ReturnType<typeof render>;
    const handlers: UploadProps = {};

    const props: UploadProps = {
      action: '/test',
      data: { a: 1, b: 2 },
      multiple: true,
      accept: '.png',
      onStart(file) {
        console.log('onStart', file, file.name);
        if (handlers.onStart) {
          handlers.onStart(file);
        }
      },
      onSuccess(ret, file) {
        console.log('onSuccess', ret);
        if (handlers.onSuccess) {
          handlers.onSuccess(ret, file, null!);
        }
      },
      onProgress(step, file) {
        console.log('onProgress', step, file);
      },
      onError(err, result, file) {
        console.log('onError', err);
        if (handlers.onError) {
          handlers.onError(err, result, file);
        }
      },
    };

    beforeEach(() => {
      uploader = render(<Upload {...props} />);
    });

    afterEach(() => {
      uploader.unmount();
    });

    it('with id', () => {
      const { container } = render(<Upload id="bamboo" />);
      expect(container.querySelector('input')!.id).toBe('bamboo');
    });

    // https://github.com/ant-design/ant-design/issues/50643
    it('with name', () => {
      const { container } = render(<Upload name="bamboo" />);
      expect(container.querySelector('input')!.name).toBe('bamboo');
    });

    it('should pass through data & aria attributes', () => {
      const { container } = render(
        <Upload
          data-testid="data-testid"
          data-my-custom-attr="custom data attribute"
          aria-label="Upload a file"
        />,
      );

      const input = container.querySelector('input')!;
      expect(input).toHaveAttribute('data-testid', 'data-testid');
      expect(input).toHaveAttribute('data-my-custom-attr', 'custom data attribute');
      expect(input).toHaveAttribute('aria-label', 'Upload a file');
    });

    it('should pass through role attributes', () => {
      const { container } = render(<Upload role="button" />);
      expect(container.querySelector('input')!.getAttribute('role')).toBe('button');
    });

    it('should not pass through unknown props', () => {
      const { container } = render(
        <Upload
          {...({
            customProp: "This shouldn't be rendered to DOM",
          } as any)}
        />,
      );
      expect(container.querySelector('input')!.hasAttribute('customProp')).toBe(false);
    });

    it('create works', () => {
      const { container } = render(<Upload />);
      const spans = container.querySelectorAll('span');
      expect(spans.length).toBeGreaterThan(0);
    });

    it('upload success', done => {
      const input = uploader.container.querySelector('input')!;
      const files = [
        {
          name: 'success.png',
          toString() {
            return this.name;
          },
        },
      ];
      (files as any).item = (i: number) => files[i];

      handlers.onSuccess = (ret, file) => {
        expect(ret[1]).toEqual(file.name);
        expect(file).toHaveProperty('uid');
        done();
      };

      handlers.onError = err => {
        done(err);
      };

      fireEvent.change(input, {
        target: { files },
      });
      setTimeout(() => {
        requests[0].respond(200, {}, `["","${files[0].name}"]`);
      }, 100);
    });

    it('upload error', done => {
      const input = uploader.container.querySelector('input')!;

      const files = [
        {
          name: 'error.png',
          toString() {
            return this.name;
          },
        },
      ];
      (files as any).item = (i: number) => files[i];

      handlers.onError = (err: any, ret) => {
        expect(err instanceof Error).toEqual(true);
        expect(err.status).toEqual(400);
        expect(ret).toEqual('error 400');
        done();
      };

      fireEvent.change(input, {
        target: { files },
      });
      setTimeout(() => {
        requests[0].respond(400, {}, `error 400`);
      }, 100);
    });

    it('can retry after a custom request reports an error synchronously', async () => {
      const ref = React.createRef<Upload>();
      const onError = jest.fn();
      const abort = jest.fn();
      const { container } = render(
        <Upload
          ref={ref}
          onError={onError}
          customRequest={({ onError: fail }) => {
            fail(new Error('upload failed'));
            return { abort };
          }}
        />,
      );
      fireEvent.change(container.querySelector('input'), {
        target: { files: [new File(['data'], 'retry.txt')] },
      });
      await waitFor(() => expect(onError).toHaveBeenCalledTimes(1));

      ref.current.retry(onError.mock.calls[0][2]);
      await waitFor(() => expect(onError).toHaveBeenCalledTimes(2));
      expect(abort).not.toHaveBeenCalled();
    });

    it('keeps a void custom request pending until its callback fires', async () => {
      const ref = React.createRef<Upload>();
      const file = Object.assign(new File(['data'], 'pending.txt'), { uid: 'pending' });
      const send = jest.fn();
      render(<Upload ref={ref} customRequest={send} />);

      ref.current.retry(file);
      ref.current.retry(file);
      await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
      send.mock.calls[0][0].onError(new Error('retry'));
      ref.current.retry(file);
      await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    });

    it('ignores retry during upload even if the original finishes before processing would resume', async () => {
      const ref = React.createRef<Upload>();
      const file = Object.assign(new File(['data'], 'during.txt'), { uid: 'during' });
      let resume: () => void;
      const pending = new Promise<void>(resolve => {
        resume = resolve;
      });
      const beforeUpload = jest.fn().mockReturnValueOnce(true).mockReturnValue(pending);
      const send = jest.fn();
      render(<Upload ref={ref} beforeUpload={beforeUpload} customRequest={send} />);

      ref.current.retry(file);
      await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
      ref.current.retry(file);
      send.mock.calls[0][0].onSuccess({});
      resume();
      await sleep(0);
      expect(send).toHaveBeenCalledTimes(1);
      expect(beforeUpload).toHaveBeenCalledTimes(1);

      ref.current.retry(file);
      await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    });

    it('ignores old callbacks without losing the new abort handle', async () => {
      const ref = React.createRef<Upload>();
      const file = Object.assign(new File(['data'], 'again.txt'), { uid: 'again' });
      const abort = jest.fn();
      const notify = jest.fn();
      const send = jest.fn().mockReturnValueOnce(undefined).mockReturnValue({ abort });
      render(
        <Upload
          ref={ref}
          customRequest={send}
          onProgress={notify}
          onError={notify}
          onSuccess={notify}
        />,
      );

      ref.current.retry(file);
      await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
      ref.current.abort(file);
      ref.current.retry(file);
      await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
      const old = send.mock.calls[0][0];
      old.onProgress({ percent: 90 });
      old.onSuccess({});
      old.onError(new Error('late'));
      expect(notify).not.toHaveBeenCalled();
      ref.current.abort(file);
      expect(abort).toHaveBeenCalledTimes(1);
    });

    it('does not start a request cancelled in onStart', async () => {
      const ref = React.createRef<Upload>();
      const file = Object.assign(new File(['data'], 'start.txt'), { uid: 'start' });
      const send = jest.fn();
      const onStart = jest.fn(() => ref.current.abort(file));
      render(<Upload ref={ref} onStart={onStart} customRequest={send} />);

      ref.current.retry(file);
      await waitFor(() => expect(onStart).toHaveBeenCalledTimes(1));
      expect(send).not.toHaveBeenCalled();
    });

    it.each(['abort', 'unmount'])('handles %s during synchronous progress', async action => {
      const ref = React.createRef<Upload>();
      const file = Object.assign(new File(['data'], 'cancel.txt'), { uid: 'cancel' });
      const abort = jest.fn();
      const { unmount } = render(
        <Upload
          ref={ref}
          onProgress={() => (action === 'abort' ? ref.current.abort(file) : unmount())}
          customRequest={({ onProgress }) => {
            onProgress({ percent: 0 });
            return { abort };
          }}
        />,
      );

      ref.current.retry(file);
      await waitFor(() => expect(abort).toHaveBeenCalledTimes(1));
    });

    it('tracks the handle when an adapter catches a progress exception', async () => {
      const ref = React.createRef<Upload>();
      const file = Object.assign(new File(['a'], 'progress.txt'), { uid: 'progress' });
      const error = new Error('progress failed');
      const onError = jest.fn();
      const abort = jest.fn();
      const send = jest.fn(({ onProgress }) => {
        expect(() => onProgress({ percent: 0 })).toThrow(error);
        return { abort };
      });
      render(
        <Upload
          ref={ref}
          customRequest={send}
          onError={onError}
          onProgress={() => {
            throw error;
          }}
        />,
      );
      ref.current.retry(file);
      await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
      ref.current.abort(file);
      expect(abort).toHaveBeenCalledTimes(1);
      expect(onError).not.toHaveBeenCalled();
    });

    it('allows retry if abort reports completion before throwing', async () => {
      const ref = React.createRef<Upload>();
      const file = Object.assign(new File(['a'], 'done.txt'), { uid: 'done' });
      const error = new Error('cleanup failed');
      const send = jest.fn().mockImplementationOnce(({ onError }) => ({
        abort() {
          onError(new Error('cancelled'));
          throw error;
        },
      }));
      render(<Upload ref={ref} customRequest={send} />);
      ref.current.retry(file);
      await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
      expect(() => ref.current.abort(file)).toThrow(error);
      ref.current.retry(file);
      await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    });

    it('keeps the handle and blocks retry when abort throws', async () => {
      const ref = React.createRef<Upload>();
      const file = Object.assign(new File(['a'], 'cancel.txt'), { uid: 'active' });
      const error = new Error('could not stop');
      const abort = jest.fn().mockImplementationOnce(() => {
        throw error;
      });
      const send = jest.fn().mockReturnValue({ abort });
      render(<Upload ref={ref} customRequest={send} />);
      ref.current.retry(file);
      await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
      expect(() => ref.current.abort(file)).toThrow(error);

      ref.current.retry(file);
      await sleep(0);
      expect(send).toHaveBeenCalledTimes(1);
      ref.current.abort(file);
      expect(abort).toHaveBeenCalledTimes(2);
      ref.current.retry(file);
      await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    });

    it.each(['start', 'progress', 'abort', 'success'])(
      'reports a throwing %s callback separately and continues the batch',
      async phase => {
        const ref = React.createRef<Upload>();
        const onError = jest.fn();
        const onSuccess = jest.fn();
        const error = new Error(phase);
        const fail = () => {
          throw error;
        };
        const report = jest.fn();
        const original = Object.getOwnPropertyDescriptor(window, 'reportError');
        Object.defineProperty(window, 'reportError', { configurable: true, value: report });
        try {
          const files = [new File(['a'], 'first.txt'), new File(['b'], 'second.txt')];
          const { container } = render(
            <Upload
              multiple
              ref={ref}
              onError={onError}
              onSuccess={(result, file, xhr) => {
                if (file === files[0] && phase === 'success') fail();
                onSuccess(result, file, xhr);
              }}
              onStart={file => {
                if (file === files[0] && phase === 'start') fail();
              }}
              onProgress={(_, file) => {
                if (phase === 'progress') fail();
                ref.current.abort(file);
              }}
              customRequest={({ file, onProgress, onSuccess: complete }) => {
                if (file === files[0] && phase !== 'success') {
                  onProgress({ percent: 0 });
                  return { abort: jest.fn().mockImplementationOnce(fail) };
                }
                complete({});
              }}
            />,
          );
          fireEvent.change(container.querySelector('input'), { target: { files } });
          await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
          expect(onSuccess.mock.calls[0][1]).toBe(files[1]);
          expect(report).toHaveBeenCalledTimes(1);
          expect(report).toHaveBeenCalledWith(error);
          expect(onError).not.toHaveBeenCalled();
        } finally {
          if (original) Object.defineProperty(window, 'reportError', original);
          else Reflect.deleteProperty(window, 'reportError');
        }
      },
    );

    it('still aborts the remaining files if an abort throws during unmount', async () => {
      const error = new Error('abort failed');
      const abort = jest.fn().mockImplementationOnce(() => {
        throw error;
      });
      const send = jest.fn(() => ({ abort }));
      const { container, unmount } = render(<Upload multiple customRequest={send} />);

      fireEvent.change(container.querySelector('input'), {
        target: { files: [new File(['a'], 'first.txt'), new File(['b'], 'second.txt')] },
      });
      await waitFor(() => expect(send).toHaveBeenCalledTimes(2));

      const original = Object.getOwnPropertyDescriptor(window, 'reportError');
      Object.defineProperty(window, 'reportError', { configurable: true, value: undefined });
      errorMock.mockImplementationOnce(() => {});
      try {
        unmount();
        expect(abort).toHaveBeenCalledTimes(2);
        expect(errorMock).toHaveBeenCalledWith(error);
      } finally {
        if (original) Object.defineProperty(window, 'reportError', original);
        else Reflect.deleteProperty(window, 'reportError');
      }
    });

    it('reports a thrown request and continues the batch and retry', async () => {
      const ref = React.createRef<Upload>();
      const onError = jest.fn();
      const error = new Error('unable to start');
      const send = jest.fn().mockImplementationOnce(() => {
        throw error;
      });
      const { container } = render(
        <Upload multiple ref={ref} customRequest={send} onError={onError} />,
      );

      const files = [new File(['a'], 'first.txt'), new File(['b'], 'second.txt')];
      fireEvent.change(container.querySelector('input'), { target: { files } });
      await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
      expect(onError).toHaveBeenCalledTimes(1);
      expect(onError).toHaveBeenCalledWith(error, undefined, files[0]);
      expect(send.mock.calls[1][0].file).toBe(files[1]);

      ref.current.retry(onError.mock.calls[0][2]);
      await waitFor(() => expect(send).toHaveBeenCalledTimes(3));
    });

    it('does not abort a synchronously completed upload on unmount', async () => {
      const onSuccess = jest.fn();
      const abort = jest.fn();
      const { container, unmount } = render(
        <Upload
          onSuccess={onSuccess}
          customRequest={({ onSuccess: complete }) => {
            complete({});
            return { abort };
          }}
        />,
      );
      fireEvent.change(container.querySelector('input'), {
        target: { files: [new File(['data'], 'complete.txt')] },
      });
      await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
      unmount();
      expect(abort).not.toHaveBeenCalled();
    });

    it('retry should make new request', done => {
      const uploadRef = React.createRef<any>();
      render(<Upload ref={uploadRef} action="/test" />);

      const file = {
        name: 'retry.png',
        toString() {
          return this.name;
        },
      };
      const files = [file];
      (files as any).item = (i: number) => files[i];

      const initialRequestCount = requests.length;

      uploadRef.current.retry(file as any);

      setTimeout(() => {
        expect(requests.length).toBe(initialRequestCount + 1);
        done();
      }, 100);
    });

    it('retry should not make request when action rejects', done => {
      const uploadRef = React.createRef<any>();
      render(
        <Upload
          ref={uploadRef}
          action={async () => {
            throw new Error('action error');
          }}
        />,
      );

      const file = {
        name: 'reject.png',
        toString() {
          return this.name;
        },
      };

      const initialRequestCount = requests.length;

      uploadRef.current.retry(file as any);

      setTimeout(() => {
        expect(requests.length).toBe(initialRequestCount);
        done();
      }, 100);
    });

    it('retry should not start overlapping request for the same file', done => {
      const uploadRef = React.createRef<any>();
      render(<Upload ref={uploadRef} action="/test" />);

      const file = {
        name: 'overlap.png',
        toString() {
          return this.name;
        },
      };
      (file as any).uid = 'fixed-overlap-uid';

      const initialRequestCount = requests.length;

      uploadRef.current.retry(file as any);
      uploadRef.current.retry(file as any);

      setTimeout(() => {
        expect(requests.length).toBe(initialRequestCount + 1);

        expect(requests[requests.length - 1].aborted).toBeFalsy();

        uploadRef.current.abort(file);
        expect(requests[requests.length - 1].aborted).toBe(true);
        done();
      }, 100);
    });

    it('drag to upload', done => {
      const input = uploader.container.querySelector('input')!;

      const files = [
        {
          name: 'success.png',
          toString() {
            return this.name;
          },
        },
      ];
      (files as any).item = (i: number) => files[i];

      handlers.onSuccess = (ret, file) => {
        expect(ret[1]).toEqual(file.name);
        expect(file).toHaveProperty('uid');
        done();
      };

      handlers.onError = err => {
        done(err);
      };

      fireEvent.change(input, {
        target: { files },
      });

      setTimeout(() => {
        requests[0].respond(200, {}, `["","${files[0].name}"]`);
      }, 100);
    });

    it('drag unaccepted type files to upload will not trigger onStart', done => {
      const input = uploader.container.querySelector('input')!;
      const files = [
        {
          name: 'success.jpg',
          toString() {
            return this.name;
          },
        },
      ];
      (files as any).item = (i: number) => files[i];

      fireEvent.drop(input, {
        dataTransfer: { files },
      });
      const mockStart = jest.fn();
      handlers.onStart = mockStart;
      setTimeout(() => {
        expect(mockStart.mock.calls.length).toBe(0);
        done();
      }, 100);
    });

    it('drag files with multiple false', done => {
      const { container } = render(<Upload {...props} multiple={false} />);
      const input = container.querySelector('input')!;
      const files = [
        new File([''], 'success.png', { type: 'image/png' }),
        new File([''], 'filtered.png', { type: 'image/png' }),
      ];
      Object.defineProperty(files, 'item', {
        value: i => files[i],
      });

      // Only can trigger once
      let triggerTimes = 0;
      handlers.onStart = () => {
        triggerTimes += 1;
      };
      handlers.onSuccess = (ret, file) => {
        try {
          expect(ret[1]).toEqual(file.name);
          expect(file).toHaveProperty('uid');
          expect(triggerTimes).toEqual(1);
          done();
        } catch (error) {
          done(error);
        }
      };
      handlers.onError = error => {
        done(error);
      };

      Object.defineProperty(input, 'files', {
        value: files,
      });

      fireEvent.drop(input, { dataTransfer: { files } });

      setTimeout(() => {
        handlers.onSuccess!(['', files[0].name] as any, files[0] as any, null!);
      }, 100);
    });

    it('paste to upload', async () => {
      const { container } = render(<Upload {...props} pastable />);
      const input = container.querySelector('input')!;

      const files = [
        {
          name: 'success.png',
          toString() {
            return this.name;
          },
        },
      ];
      (files as any).item = (i: number) => files[i];

      handlers.onSuccess = (ret, file) => {
        expect(ret[1]).toEqual(file.name);
        expect(file).toHaveProperty('uid');
      };

      handlers.onError = err => {
        throw err;
      };

      fireEvent.paste(input, {
        clipboardData: { files },
      });

      await sleep(100);
      requests[0].respond(200, {}, `["","${files[0].name}"]`);
    });

    it('paste unaccepted type files to upload will not trigger onStart', () => {
      const input = uploader.container.querySelector('input')!;
      const files = [
        {
          name: 'success.jpg',
          toString() {
            return this.name;
          },
        },
      ];
      (files as any).item = (i: number) => files[i];

      fireEvent.paste(input, {
        clipboardData: { files },
      });
      const mockStart = jest.fn();
      handlers.onStart = mockStart;

      expect(mockStart.mock.calls.length).toBe(0);
    });

    it('paste files with multiple false', async () => {
      const { container } = render(<Upload {...props} multiple={false} pastable />);
      const input = container.querySelector('input')!;
      const files = [
        new File([''], 'success.png', { type: 'image/png' }),
        new File([''], 'filtered.png', { type: 'image/png' }),
      ];
      Object.defineProperty(files, 'item', {
        value: i => files[i],
      });

      // Only can trigger once
      let triggerTimes = 0;
      handlers.onStart = () => {
        triggerTimes += 1;
      };
      handlers.onSuccess = (ret, file) => {
        expect(ret[1]).toEqual(file.name);
        expect(file).toHaveProperty('uid');
        expect(triggerTimes).toEqual(1);
      };
      handlers.onError = error => {
        throw error;
      };
      Object.defineProperty(input, 'files', {
        value: files,
      });

      fireEvent.paste(input, { clipboardData: { files } });

      await sleep(100);
      handlers.onSuccess!(['', files[0].name] as any, files[0] as any, null!);
    });

    it('support action and data is function returns Promise', async () => {
      const action: any = () => {
        return new Promise(resolve => {
          setTimeout(() => {
            resolve('/upload.do');
          }, 1000);
        });
      };
      const data: any = () => {
        return new Promise(resolve => {
          setTimeout(() => {
            resolve({ field1: 'a' });
          }, 1000);
        });
      };
      const { container } = render(<Upload data={data} action={action} />);
      const input = container.querySelector('input')!;
      const files = [new File([''], 'success.png', { type: 'image/png' })];
      Object.defineProperty(files, 'item', {
        value: i => files[i],
      });
      fireEvent.change(input, { target: { files } });

      await new Promise(resolve => setTimeout(resolve, 100));
      await new Promise(resolve => setTimeout(resolve, 2000));
    });

    it('should pass file to request', done => {
      const fakeRequest = jest.fn(file => {
        expect(file).toEqual(
          expect.objectContaining({
            filename: 'file', // <= https://github.com/react-component/upload/pull/574
            file: expect.any(File),
            method: 'post',
            onError: expect.any(Function),
            onProgress: expect.any(Function),
            onSuccess: expect.any(Function),
            data: expect.anything(),
          }),
        );

        done();
      });

      const { container } = render(<Upload customRequest={fakeRequest} />);
      const input = container.querySelector('input')!;
      const files = [new File([''], 'success.png', { type: 'image/png' })];
      Object.defineProperty(files, 'item', {
        value: i => files[i],
      });

      fireEvent.change(input, { target: { files } });
    });

    it('should call preventDefault when paste contains files', () => {
      const { container } = render(<Upload {...props} pastable />);
      const input = container.querySelector('input')!;

      const files = [new File([''], 'test.png', { type: 'image/png' })];

      const preventDefaultSpy = jest.spyOn(Event.prototype, 'preventDefault');

      fireEvent.paste(input, {
        clipboardData: {
          items: [{ kind: 'file' }],
          files,
        },
      });

      expect(preventDefaultSpy).toHaveBeenCalledTimes(1);
      preventDefaultSpy.mockRestore();
    });

    it('should not call preventDefault when paste contains no files', () => {
      const { container } = render(<Upload {...props} pastable />);
      const input = container.querySelector('input')!;

      const preventDefaultSpy = jest.spyOn(Event.prototype, 'preventDefault');

      fireEvent.paste(input, {
        clipboardData: {
          items: [{ kind: 'string' }],
          files: [],
        },
      });

      expect(preventDefaultSpy).toHaveBeenCalledTimes(0);
      preventDefaultSpy.mockRestore();
    });
  });

  describe('directory uploader', () => {
    if (typeof FormData === 'undefined') {
      return;
    }

    let uploader: ReturnType<typeof render>;
    const handlers: UploadProps = {};

    const props: UploadProps = {
      action: '/test',
      data: { a: 1, b: 2 },
      directory: true,
      accept: '.png',
      onStart(file) {
        console.log('onStart', file, file.name);
        if (handlers.onStart) {
          handlers.onStart(file);
        }
      },
      onSuccess(ret, file) {
        console.log('onSuccess', ret);
        if (handlers.onSuccess) {
          handlers.onSuccess(ret, file, null!);
        }
      },
      onProgress(step, file) {
        console.log('onProgress', step, file);
      },
      onError(err, result, file) {
        console.log('onError', err);
        if (handlers.onError) {
          handlers.onError(err, result, file);
        }
      },
    };

    beforeEach(() => {
      uploader = render(<Upload {...props} />);
    });

    it('beforeUpload should run after all children files are parsed', done => {
      const props = { action: '/test', directory: true, accept: '.png' };
      const mockBeforeUpload = jest.fn();
      const beforeUpload = (file, fileList) => {
        console.log('beforeUpload', file, fileList);
        mockBeforeUpload(file, fileList);
      };
      const Test = () => {
        return <Upload {...props} beforeUpload={beforeUpload} />;
      };

      const { container } = render(<Test />);
      const files = {
        name: 'foo',
        children: [
          {
            name: 'bar',
            children: [
              {
                name: '1.png',
              },
              {
                name: '2.png',
              },
              {
                name: 'rc',
                children: [
                  {
                    name: '5.webp',
                  },
                  {
                    name: '4.webp',
                  },
                ],
              },
            ],
          },
        ],
      };
      const input = container.querySelector('input')!;
      fireEvent.drop(input, { dataTransfer: { items: [makeDataTransferItem(files)] } });
      setTimeout(() => {
        expect(mockBeforeUpload.mock.calls.length).toBe(2);
        expect(mockBeforeUpload.mock.calls[0][1].length).toBe(2);
        expect(mockBeforeUpload.mock.calls[1][1].length).toBe(2);
        done();
      }, 100);
    });

    it('unaccepted type files to upload will not trigger onStart', done => {
      const input = uploader.container.querySelector('input')!;
      const files = {
        name: 'foo',
        children: [
          {
            name: 'bar',
            children: [
              {
                name: 'unaccepted.webp',
              },
            ],
          },
        ],
      };

      fireEvent.drop(input, { dataTransfer: { items: [makeDataTransferItem(files)] } });
      const mockStart = jest.fn();
      handlers.onStart = mockStart;
      setTimeout(() => {
        expect(mockStart.mock.calls.length).toBe(0);
        done();
      }, 100);
    });

    it('dragging and dropping a non file with a file does not prevent the file from being uploaded', done => {
      const input = uploader.container.querySelector('input')!;
      const file = {
        name: 'success.png',
      };
      fireEvent.drop(input, {
        dataTransfer: { items: [{ webkitGetAsEntry: () => null }, makeDataTransferItem(file)] },
      });
      const mockStart = jest.fn();
      handlers.onStart = mockStart;
      setTimeout(() => {
        expect(mockStart.mock.calls.length).toBe(1);
        done();
      }, 100);
    });

    it('dragging and dropping files to upload through asynchronous file reading is run normal', done => {
      const input = uploader.container.querySelector('input')!;

      const files = {
        name: 'foo',
        children: [
          {
            name: 'bar',
            children: [
              {
                name: '1.png',
              },
              {
                name: '2.png',
              },
              {
                name: 'rc',
                children: [
                  {
                    name: '5.webp',
                  },
                  {
                    name: '4.webp',
                  },
                ],
              },
            ],
          },
        ],
      };
      fireEvent.drop(input, { dataTransfer: { items: [makeDataTransferItemAsync(files)] } });
      const mockStart = jest.fn();
      handlers.onStart = mockStart;

      setTimeout(() => {
        expect(mockStart.mock.calls.length).toBe(2);
        done();
      }, 1000);
    });

    it('dragging and dropping files to upload through asynchronous file reading with some readEntries method throw error', done => {
      const input = uploader.container.querySelector('input')!;

      const files = {
        name: 'foo',
        children: [
          {
            name: 'bar',
            error: true,
            children: [
              {
                name: '1.png',
              },
              {
                name: 'ffc',
                children: [
                  {
                    name: '7.png',
                  },
                  {
                    name: '8.png',
                  },
                ],
              },
            ],
          },
          {
            name: 'rc',
            children: [
              {
                name: '3.png',
              },
              {
                name: '4.webp',
              },
            ],
          },
        ],
      };

      const preventDefaultSpy = jest.spyOn(Event.prototype, 'preventDefault');

      fireEvent.dragOver(input);
      expect(preventDefaultSpy).toHaveBeenCalledTimes(1);

      fireEvent.drop(input, { dataTransfer: { items: [makeDataTransferItemAsync(files)] } });
      const mockStart = jest.fn();
      handlers.onStart = mockStart;

      setTimeout(() => {
        expect(mockStart.mock.calls.length).toBe(1);
        done();
      }, 1000);

      preventDefaultSpy.mockRestore();
    });

    it('unaccepted type files to upload will not trigger onStart when select directory', done => {
      const input = uploader.container.querySelector('input')!;
      const files = [
        {
          name: 'unaccepted.webp',
        },
      ];
      fireEvent.change(input, { target: { files } });
      const mockStart = jest.fn();
      handlers.onStart = mockStart;
      setTimeout(() => {
        expect(mockStart.mock.calls.length).toBe(0);
        done();
      }, 100);
    });

    it('accept if type is invalidate', done => {
      resetWarned();
      const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

      const { container } = render(<Upload {...props} accept="jpg,png" />);

      const input = container.querySelector('input')!;
      const files = [
        {
          name: 'unaccepted.webp',
        },
      ];
      fireEvent.change(input, { target: { files } });
      const mockStart = jest.fn();
      handlers.onStart = mockStart;

      expect(errSpy).toHaveBeenCalledWith(
        "Warning: Upload takes an invalidate 'accept' type 'jpg'.Skip for check.",
      );

      setTimeout(() => {
        expect(mockStart.mock.calls.length).toBe(1);

        errSpy.mockRestore();
        done();
      }, 100);
    });

    it('paste directory', async () => {
      const { container } = render(<Upload {...props} pastable />);
      const rcUpload = container.querySelector('.rc-upload')!;
      const files = {
        name: 'foo',
        children: [
          {
            name: '1.png',
          },
        ],
      };

      fireEvent.mouseEnter(rcUpload);
      fireEvent.paste(rcUpload, { clipboardData: { items: [makeDataTransferItem(files)] } });
      const mockStart = jest.fn();
      handlers.onStart = mockStart;

      await sleep(100);
      expect(mockStart.mock.calls.length).toBe(1);
    });
  });

  describe('accept', () => {
    if (typeof FormData === 'undefined') {
      return;
    }

    let uploader: ReturnType<typeof render>;
    const handlers: UploadProps = {};

    const props: UploadProps = {
      action: '/test',
      data: { a: 1, b: 2 },
      directory: true,
      onStart(file) {
        if (handlers.onStart) {
          handlers.onStart(file);
        }
      },
    };

    function test(
      desc: string,
      value?: string,
      files?: object[],
      expectCallTimes?: number,
      errorMessage?: string,
      extraProps?: Partial<UploadProps>,
    ) {
      it(desc, done => {
        resetWarned();
        const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

        uploader = render(<Upload {...props} {...extraProps} accept={value} />);
        const input = uploader.container.querySelector('input')!;
        fireEvent.change(input, { target: { files } });
        const mockStart = jest.fn();
        handlers.onStart = mockStart;

        if (errorMessage) {
          expect(errSpy).toHaveBeenCalledWith(errorMessage);
        }

        setTimeout(() => {
          expect(mockStart.mock.calls.length).toBe(expectCallTimes);

          errSpy.mockRestore();
          done();
        }, 100);
      });
    }

    test(
      'default',
      undefined,
      [
        {
          name: 'accepted.webp',
        },
        {
          name: 'accepted.png',
        },
        {
          name: 'accepted.txt',
        },
      ],
      3,
    );

    test(
      'matches MIME accept tokens without case sensitivity',
      'IMAGE/PNG, TeXt/*',
      [
        { name: 'image.png', type: 'image/png' },
        { name: 'note.txt', type: 'text/plain' },
        { name: 'other.pdf', type: 'application/pdf' },
      ],
      2,
    );

    test(
      'trims an all-files wildcard in a comma-separated accept list',
      '.png, */* ',
      [{ name: 'note.txt', type: 'text/plain' }],
      1,
    );

    test(
      'support .png',
      '.png',
      [
        {
          name: 'unaccepted.webp',
        },
        {
          name: 'accepted.png',
        },
      ],
      1,
    );

    test(
      'support .jpg and .jpeg',
      '.jpg',
      [
        {
          name: 'unaccepted.webp',
        },
        {
          name: 'accepted.jpg',
        },
        {
          name: 'accepted.jpeg',
        },
      ],
      2,
    );

    test(
      'support .ext,ext',
      '.png,.txt',
      [
        {
          name: 'accepted.png',
        },
        {
          name: 'unaccepted.jpg',
        },
        {
          name: 'accepted.txt',
        },
      ],
      2,
    );

    test(
      'support image/type',
      'image/jpeg',
      [
        {
          name: 'unaccepted.png',
          type: 'image/png',
        },
        {
          name: 'accepted.jpg',
          type: 'image/jpeg',
        },
      ],
      1,
    );

    test(
      'support image/*',
      'image/*',
      [
        {
          name: 'accepted.png',
          type: 'image/png',
        },
        {
          name: 'accepted.jpg',
          type: 'image/jpeg',
        },
        {
          name: 'unaccepted.text',
          type: 'text/plain',
        },
      ],
      2,
    );

    test(
      'support *',
      '*',
      [
        {
          name: 'accepted.png',
          type: 'image/png',
        },
        {
          name: 'accepted.text',
          type: 'text/plain',
        },
      ],
      2,
    );

    test(
      'support */*',
      '*/*',
      [
        {
          name: 'accepted.png',
          type: 'image/png',
        },
        {
          name: 'accepted.text',
          type: 'text/plain',
        },
      ],
      2,
    );

    test(
      'invalidate type should skip',
      'jpg',
      [
        {
          name: 'accepted.png',
          type: 'image/png',
        },
        {
          name: 'accepted.text',
          type: 'text/plain',
        },
      ],
      2,
      "Warning: Upload takes an invalidate 'accept' type 'jpg'.Skip for check.",
    );

    test(
      'should skip when select file',
      '.png',
      [
        {
          name: 'accepted.png',
          type: 'image/png',
        },
        {
          name: 'unaccepted.text',
          type: 'text/plain',
        },
      ],
      2,
      '',
      {
        directory: false,
      },
    );
  });

  describe('AcceptConfig', () => {
    let uploader: ReturnType<typeof render>;
    const handlers: UploadProps = {};

    const props: UploadProps = {
      action: '/test',
      data: { a: 1, b: 2 },
      directory: true, // Enable format filtering
      onStart(file) {
        if (handlers.onStart) {
          handlers.onStart(file);
        }
      },
    };

    function testAcceptConfig(desc: string, accept: any, files: object[], expectCallTimes: number) {
      it(desc, done => {
        uploader = render(<Upload {...props} accept={accept} />);
        const input = uploader.container.querySelector('input')!;
        fireEvent.change(input, { target: { files } });
        const mockStart = jest.fn();
        handlers.onStart = mockStart;

        setTimeout(() => {
          expect(mockStart.mock.calls.length).toBe(expectCallTimes);
          done();
        }, 100);
      });
    }

    testAcceptConfig(
      'should work with format only',
      { format: '.png' },
      [{ name: 'test.png' }, { name: 'test.jpg' }],
      1,
    );

    testAcceptConfig(
      'should work with filter: native',
      { format: '.png', filter: 'native' },
      [{ name: 'test.png' }, { name: 'test.jpg' }],
      2, // native filter bypasses format check
    );

    testAcceptConfig(
      'should work with custom filter function',
      {
        format: '.png',
        filter: (file: any) => file.name.includes('custom'),
      },
      [{ name: 'custom.jpg' }, { name: 'test.png' }],
      1, // only custom.jpg passes custom filter
    );

    testAcceptConfig(
      'should work with MIME type format',
      { format: 'image/*' },
      [
        { name: 'test.png', type: 'image/png' },
        { name: 'doc.txt', type: 'text/plain' },
      ],
      1, // only image file passes
    );
  });

  describe('transform file before request', () => {
    let uploader: ReturnType<typeof render>;
    beforeEach(() => {
      uploader = render(<Upload />);
    });

    afterEach(() => {
      uploader.unmount();
    });

    it('noes not affect receive origin file when transform file is null', done => {
      const handlers: UploadProps = {};
      const props: UploadProps = {
        action: '/test',
        onSuccess(ret, file) {
          if (handlers.onSuccess) {
            handlers.onSuccess(ret, file, null!);
          }
        },
        transformFile() {
          return null;
        },
      } as any;
      const { container } = render(<Upload {...props} />);
      const input = container.querySelector('input')!;

      const files = [
        {
          name: 'success.png',
          toString() {
            return this.name;
          },
        },
      ];

      (files as any).item = i => files[i];

      handlers.onSuccess = (ret, file) => {
        expect(ret[1]).toEqual(file.name);
        expect(file).toHaveProperty('uid');
        done();
      };

      fireEvent.change(input, { target: { files } });

      setTimeout(() => {
        requests[0].respond(200, {}, `["","${files[0].name}"]`);
      }, 100);
    });
  });

  describe('onBatchStart', () => {
    const files = [new File([], 'bamboo.png'), new File([], 'light.png')];

    const batchEventFiles = files.map(file =>
      expect.objectContaining({
        file,
      }),
    );

    async function testWrapper(props?: UploadProps) {
      const onBatchStart = jest.fn();
      const { container } = render(<Upload onBatchStart={onBatchStart} {...props} />);

      fireEvent.change(container.querySelector('input')!, {
        target: {
          files,
        },
      });

      // Always wait 500ms to done the test
      await sleep();

      expect(onBatchStart).toHaveBeenCalled();

      return onBatchStart;
    }

    it('trigger without pending', async () => {
      const onBatchStart = await testWrapper();
      expect(onBatchStart).toHaveBeenCalledWith(batchEventFiles);
    });

    it('trigger with beforeUpload delay', async () => {
      const beforeUpload = jest.fn(async file => {
        if (file.name === 'bamboo.png') {
          await sleep(100);
          return true;
        }
        return true;
      });

      const onBatchStart = await testWrapper({ beforeUpload });

      expect(beforeUpload).toHaveBeenCalledTimes(2);
      expect(onBatchStart).toHaveBeenCalledWith(batchEventFiles);
    });

    it('beforeUpload but one is deny', async () => {
      const beforeUpload = jest.fn(async file => {
        if (file.name === 'light.png') {
          await sleep(100);
          return false;
        }
        return true;
      });

      const onStart = jest.fn();
      const onBatchStart = await testWrapper({ beforeUpload, onStart });

      expect(onStart).toHaveBeenCalledTimes(1);
      expect(beforeUpload).toHaveBeenCalledTimes(2);
      expect(onBatchStart).toHaveBeenCalledWith(
        files.map(file =>
          expect.objectContaining({
            file,
            parsedFile: file.name === 'light.png' ? null : file,
          }),
        ),
      );
    });

    it('action delay', async () => {
      const action = jest.fn(async file => {
        await sleep(100);
        return 'test';
      });

      const onBatchStart = await testWrapper({ action });

      expect(action).toHaveBeenCalledTimes(2);
      expect(onBatchStart).toHaveBeenCalledWith(batchEventFiles);
    });

    it('data delay', async () => {
      const data = jest.fn(async file => {
        await sleep(100);
        return 'test';
      }) as any;

      const onBatchStart = await testWrapper({ data });

      expect(data).toHaveBeenCalledTimes(2);
      expect(onBatchStart).toHaveBeenCalledWith(batchEventFiles);
    });
  });

  it('dynamic change action in beforeUpload should work', async () => {
    const Test = () => {
      const [action, setAction] = React.useState('light');

      async function beforeUpload() {
        setAction('bamboo');
        await sleep(100);
        return true;
      }

      return <Upload beforeUpload={beforeUpload} action={action} />;
    };

    const { container } = render(<Test />);

    fireEvent.change(container.querySelector('input')!, {
      target: {
        files: [
          {
            name: 'little.png',
            toString() {
              return this.name;
            },
          },
        ],
      },
    });

    await sleep(200);

    expect(requests[0].url).toEqual('bamboo');
  });

  it('input style defaults to display none', () => {
    const { container } = render(<Upload />);
    expect(container.querySelector('input')).toHaveStyle({
      display: 'none',
    });
  });

  it('classNames and styles should work', () => {
    const { container } = render(
      <Upload classNames={{ input: 'bamboo-input' }} styles={{ input: { color: 'red' } }} />,
    );
    expect(container.querySelector('.bamboo-input')).toBeTruthy();

    expect(container.querySelector('.bamboo-input')).toHaveStyle({
      color: 'rgb(255, 0, 0)',
    });
    expect(container.querySelector('input')).toHaveStyle({
      display: 'none',
    });
  });

  it('Should be focusable and has role=button by default', () => {
    const { container } = render(<Upload />);

    expect(container.querySelector('span')!.tabIndex).toBe(0);
    expect(container.querySelector('span')).toHaveAttribute('role', 'button');
  });

  it("Should not be focusable and doesn't have role=button with hasControlInside=true", () => {
    const { container } = render(<Upload hasControlInside />);

    expect(container.querySelector('span')!.tabIndex).not.toBe(0);
    expect(container.querySelector('span')!).not.toHaveAttribute('role', 'button');
  });

  it('opens the picker once per wrapper click or Enter press and forwards the event', () => {
    const onClick = jest.fn();
    const { container } = render(<Upload onClick={onClick} />);
    const input = container.querySelector('input');
    const click = jest.spyOn(input, 'click');
    const wrapper = container.querySelector('span');

    fireEvent.click(wrapper);
    expect(click).toHaveBeenCalledTimes(1);
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(onClick.mock.calls[0][0].type).toBe('click');

    fireEvent.keyDown(wrapper, { key: 'Enter' });
    expect(click).toHaveBeenCalledTimes(2);
    expect(onClick).toHaveBeenCalledTimes(2);
    expect(onClick.mock.calls[1][0].type).toBe('keydown');
  });

  it('opens the current input from an external button without a wrapper click', () => {
    const upload = React.createRef<Upload>();
    const onClick = jest.fn();
    const beforeUpload = jest.fn(() => false);
    const { container } = render(
      <>
        <Upload
          ref={upload}
          openFileDialogOnClick={false}
          onClick={onClick}
          beforeUpload={beforeUpload}
        />
        <button type="button" onClick={() => upload.current.openFileDialog()}>
          Browse
        </button>
      </>,
    );

    const input = container.querySelector('input');
    const open = jest.spyOn(input, 'click');
    fireEvent.click(container.querySelector('span'));
    expect(open).not.toHaveBeenCalled();
    fireEvent.click(container.querySelector('button'));
    expect(open).toHaveBeenCalledTimes(1);
    expect(onClick).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { files: [new File(['a'], 'a.txt')] } });
    const replacement = container.querySelector('input');
    expect(replacement).not.toBe(input);
    const reopened = jest.spyOn(replacement, 'click');
    fireEvent.click(container.querySelector('button'));
    expect(reopened).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('does not open a disabled or unmounted uploader', () => {
    const ref = React.createRef<Upload>();
    const { container, unmount } = render(<Upload ref={ref} disabled />);
    const upload = ref.current;
    const click = jest.spyOn(container.querySelector('input'), 'click');
    upload.openFileDialog();
    expect(click).not.toHaveBeenCalled();
    unmount();
    expect(() => upload.openFileDialog()).not.toThrow();
  });

  it("Should not be focusable and doesn't have role=button with openFileDialogOnClick=false", () => {
    const { container } = render(<Upload openFileDialogOnClick={false} />);

    expect(container.querySelector('span')!.tabIndex).not.toBe(0);
    expect(container.querySelector('span')!).not.toHaveAttribute('role', 'button');
  });

  it('should receive same defaultRequest as src', done => {
    const { default: srcRequest } = require('../src/request');
    let receivedDefaultRequest: any;
    const customRequest = jest.fn((option, { defaultRequest }) => {
      if (option.file.name === 'test.png') {
        defaultRequest(option);
        receivedDefaultRequest = defaultRequest;
      } else {
        option.onError(new Error('custom error'));
      }
    });
    const { container } = render(<Upload customRequest={customRequest} />);

    const input = container.querySelector('input')!;
    const files = [new File([''], 'test.png')];
    Object.defineProperty(files, 'item', {
      value: i => files[i],
    });

    fireEvent.change(input, { target: { files } });
    setTimeout(() => {
      requests[0].respond(200, {}, `["","${files[0].name}"]`);
      expect(customRequest).toHaveBeenCalled();
      expect(receivedDefaultRequest).toBe(srcRequest);
      done();
    }, 100);
  });
});
