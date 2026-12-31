/* eslint no-console:0 */
import Upload from '@rc-component/upload';
import { useRef } from 'react';

const props = {
  action: '/upload.do',
  type: 'drag',
  accept: '.png',
  beforeUpload(file) {
    console.log('beforeUpload', file.name);
  },
  onStart: file => {
    console.log('onStart', file.name);
  },
  onSuccess(file) {
    console.log('onSuccess', file);
  },
  onProgress(step, file) {
    console.log('onProgress', Math.round(step.percent), file.name);
  },
  onError(err) {
    console.log('onError', err);
  },
  style: { display: 'inline-block', width: 200, height: 200, background: '#eee' },
  openFileDialogOnClick: false,
};

const Test = () => {
  const upload = useRef<Upload>(null);
  return (
    <div
      style={{
        margin: 100,
      }}
    >
      <div>
        <Upload {...props} ref={upload}>
          拖放 PNG 文件到这里
        </Upload>
        <button type="button" onClick={() => upload.current?.openFileDialog()}>
          选择文件
        </button>
      </div>
    </div>
  );
};

export default Test;
