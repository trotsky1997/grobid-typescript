#!/usr/bin/env python3
import argparse
import json
from pathlib import Path

import h5py
import numpy as np
import onnx
from onnx import TensorProto, helper, numpy_helper


def list_datasets(h5):
    names = []
    h5.visititems(lambda name, obj: names.append(name) if isinstance(obj, h5py.Dataset) else None)
    return sorted(names)


def keras_to_onnx_lstm_order(array, units):
    blocks = [array[..., i * units : (i + 1) * units] for i in range(4)]  # keras: i, f, c, o
    return np.concatenate([blocks[0], blocks[3], blocks[1], blocks[2]], axis=-1)  # onnx: i, o, f, c


def pack_keras_lstm(kernel, recurrent_kernel, bias):
    units = recurrent_kernel.shape[0]
    kernel = keras_to_onnx_lstm_order(kernel, units)
    recurrent_kernel = keras_to_onnx_lstm_order(recurrent_kernel, units)
    if bias.ndim == 2:
        bias = bias.sum(axis=0)
    bias = keras_to_onnx_lstm_order(bias, units)
    W = kernel.T.reshape(1, 4 * units, kernel.shape[0]).astype(np.float32)
    R = recurrent_kernel.T.reshape(1, 4 * units, units).astype(np.float32)
    B = np.concatenate([bias, np.zeros((4 * units,), dtype=np.float32)], axis=0).reshape(1, 8 * units).astype(np.float32)
    return units, W, R, B


def pick_embedding(names, h5, width, contains=None):
    candidates = []
    for name in names:
        arr = h5[name]
        if arr.ndim == 2 and arr.shape[1] == width:
            if contains and contains not in name:
                continue
            candidates.append(name)
    if not candidates:
        raise RuntimeError(f"No embedding matrix found with width={width} contains={contains}")
    return np.asarray(h5[candidates[0]], dtype=np.float32), candidates[0]


def collect_lstm_groups(names, h5):
    groups = {}
    for name in names:
        if not name.endswith('/kernel:0'):
            continue
        prefix = name[:-len('/kernel:0')]
        recurrent = prefix + '/recurrent_kernel:0'
        bias = prefix + '/bias:0'
        if recurrent in h5 and bias in h5:
            groups[prefix] = {
                'kernel': np.asarray(h5[name], dtype=np.float32),
                'recurrent': np.asarray(h5[recurrent], dtype=np.float32),
                'bias': np.asarray(h5[bias], dtype=np.float32),
            }
    return groups


def find_bidirectional_pair(groups, expected_input_dim):
    forwards = []
    backwards = []
    for prefix, tensors in groups.items():
        if tensors['kernel'].shape[0] != expected_input_dim:
            continue
        if '/forward_lstm' in prefix:
            forwards.append(prefix)
        elif '/backward_lstm' in prefix:
            backwards.append(prefix)
    if not forwards or not backwards:
        raise RuntimeError(f"Could not find bidirectional LSTM pair for input dim {expected_input_dim}")
    fwd = sorted(forwards)[-1]
    suffix = fwd.split('/forward_lstm', 1)[1]
    match = None
    for bwd in sorted(backwards):
        if bwd.split('/backward_lstm', 1)[1] == suffix:
            match = bwd
    if match is None:
        match = sorted(backwards)[-1]
    return groups[fwd], groups[match], fwd, match


def read_json(path: Path):
    return json.loads(path.read_text())


def make_initializer_array(name, values, dtype=np.int64):
    return numpy_helper.from_array(np.asarray(values, dtype=dtype), name)


def build_bilstm_tagger(weights_path: Path, config_path: Path, preprocessor_path: Path, out_path: Path):
    config = read_json(config_path)
    pre = read_json(preprocessor_path)
    architecture = config.get('architecture', '')
    uses_chain = bool(config.get('use_chain_crf'))
    uses_crf = bool(config.get('use_crf')) and not uses_chain
    labels = [value for _, value in sorted((pre.get('indice_tag') or {}).items(), key=lambda item: int(item[0]))]

    with h5py.File(weights_path, 'r') as h5:
        names = list_datasets(h5)
        groups = collect_lstm_groups(names, h5)
        char_embedding, char_embedding_name = pick_embedding(names, h5, int(config['char_embedding_size']))
        char_fwd, char_bwd, _, _ = find_bidirectional_pair(groups, int(config['char_embedding_size']))

        feature_embedding = None
        feature_fwd = feature_bwd = None
        if pre.get('return_features'):
            feature_embedding, _ = pick_embedding(names, h5, int(config['features_embedding_size']), 'features_embedding')
            feature_fwd, feature_bwd, _, _ = find_bidirectional_pair(groups, int(config['features_embedding_size']))

        main_input_dim = int(config['word_embedding_size']) + 2 * int(config['num_char_lstm_units'])
        if feature_embedding is not None:
            main_input_dim += 2 * int(config['features_lstm_units'])
        main_fwd, main_bwd, _, _ = find_bidirectional_pair(groups, main_input_dim)

        dense_candidates = [(name, h5[name].shape) for name in names if name.endswith('/kernel:0') and 'dense' in name]
        hidden_kernel_name = next(name for name, shape in dense_candidates if len(shape) == 2 and shape[0] == 2 * int(config['num_word_lstm_units']) and shape[1] == int(config['num_word_lstm_units']))
        hidden_bias_name = hidden_kernel_name[:-len('/kernel:0')] + '/bias:0'
        hidden_kernel = np.asarray(h5[hidden_kernel_name], dtype=np.float32)
        hidden_bias = np.asarray(h5[hidden_bias_name], dtype=np.float32)

        if uses_chain:
            output_kernel_name = next(name for name, shape in dense_candidates if shape[1] == len(labels) and shape[0] == int(config['num_word_lstm_units']))
            output_bias_name = output_kernel_name[:-len('/kernel:0')] + '/bias:0'
            transitions = np.asarray(h5[next(name for name in names if name.endswith('chain_crf/chain_crf/U:0'))], dtype=np.float32)
            start = np.asarray(h5[next(name for name in names if name.endswith('chain_crf/chain_crf/b_start:0'))], dtype=np.float32)
            end = np.asarray(h5[next(name for name in names if name.endswith('chain_crf/chain_crf/b_end:0'))], dtype=np.float32)
        else:
            output_kernel_name = next(name for name, shape in dense_candidates if shape[1] == len(labels) and shape[0] == int(config['num_word_lstm_units']))
            output_bias_name = output_kernel_name[:-len('/kernel:0')] + '/bias:0'
            transitions = np.asarray(h5[next(name for name in names if name.endswith('crf/chain_kernel:0'))], dtype=np.float32)
            start = np.asarray(h5[next(name for name in names if name.endswith('crf/left_boundary:0'))], dtype=np.float32)
            end = np.asarray(h5[next(name for name in names if name.endswith('crf/right_boundary:0'))], dtype=np.float32)
        output_kernel = np.asarray(h5[output_kernel_name], dtype=np.float32)
        output_bias = np.asarray(h5[output_bias_name], dtype=np.float32)

    char_units_fwd, char_Wf, char_Rf, char_Bf = pack_keras_lstm(char_fwd['kernel'], char_fwd['recurrent'], char_fwd['bias'])
    _, char_Wb, char_Rb, char_Bb = pack_keras_lstm(char_bwd['kernel'], char_bwd['recurrent'], char_bwd['bias'])
    main_units_fwd, main_Wf, main_Rf, main_Bf = pack_keras_lstm(main_fwd['kernel'], main_fwd['recurrent'], main_fwd['bias'])
    _, main_Wb, main_Rb, main_Bb = pack_keras_lstm(main_bwd['kernel'], main_bwd['recurrent'], main_bwd['bias'])

    feature_units = 0
    if feature_embedding is not None:
        feature_units, feature_Wf, feature_Rf, feature_Bf = pack_keras_lstm(feature_fwd['kernel'], feature_fwd['recurrent'], feature_fwd['bias'])
        _, feature_Wb, feature_Rb, feature_Bb = pack_keras_lstm(feature_bwd['kernel'], feature_bwd['recurrent'], feature_bwd['bias'])

    initializers = [
        numpy_helper.from_array(char_embedding, 'char_embeddings'),
        numpy_helper.from_array(np.concatenate([char_Wf, char_Wb], axis=0), 'char_lstm_W'),
        numpy_helper.from_array(np.concatenate([char_Rf, char_Rb], axis=0), 'char_lstm_R'),
        numpy_helper.from_array(np.concatenate([char_Bf, char_Bb], axis=0), 'char_lstm_B'),
        numpy_helper.from_array(np.concatenate([main_Wf, main_Wb], axis=0), 'main_lstm_W'),
        numpy_helper.from_array(np.concatenate([main_Rf, main_Rb], axis=0), 'main_lstm_R'),
        numpy_helper.from_array(np.concatenate([main_Bf, main_Bb], axis=0), 'main_lstm_B'),
        numpy_helper.from_array(hidden_kernel.astype(np.float32), 'hidden_W'),
        numpy_helper.from_array(hidden_bias.astype(np.float32), 'hidden_B'),
        numpy_helper.from_array(output_kernel.astype(np.float32), 'output_W'),
        numpy_helper.from_array(output_bias.astype(np.float32), 'output_B'),
        make_initializer_array('idx0', [0]),
        make_initializer_array('idx1', [1]),
        make_initializer_array('one_i64', [1]),
        make_initializer_array('char_out_dim', [2 * char_units_fwd]),
        make_initializer_array('main_out_dim', [2 * main_units_fwd]),
    ]

    if feature_embedding is not None:
        initializers.extend([
            numpy_helper.from_array(feature_embedding, 'feature_embeddings'),
            numpy_helper.from_array(np.concatenate([feature_Wf, feature_Wb], axis=0), 'feature_lstm_W'),
            numpy_helper.from_array(np.concatenate([feature_Rf, feature_Rb], axis=0), 'feature_lstm_R'),
            numpy_helper.from_array(np.concatenate([feature_Bf, feature_Bb], axis=0), 'feature_lstm_B'),
            make_initializer_array('feature_out_dim', [2 * feature_units]),
        ])

    nodes = []
    inputs = [helper.make_tensor_value_info('word_input', TensorProto.FLOAT, [1, 'seq', int(config['word_embedding_size'])])]
    input_names = ['word_input']

    if pre.get('return_chars'):
        inputs.append(helper.make_tensor_value_info('char_input', TensorProto.INT64, [1, 'seq', int(pre.get('max_char_length', config.get('max_char_length', 30)))]))
        input_names.append('char_input')
        nodes.extend([
            helper.make_node('Shape', ['word_input'], ['word_shape']),
            helper.make_node('Gather', ['word_shape', 'idx1'], ['seq_dim'], axis=0),
            helper.make_node('Squeeze', ['char_input', 'idx0'], ['char_tokens']),
            helper.make_node('Gather', ['char_embeddings', 'char_tokens'], ['char_embedded'], axis=0),
            helper.make_node('Transpose', ['char_embedded'], ['char_lstm_input'], perm=[1, 0, 2]),
            helper.make_node('LSTM', ['char_lstm_input', 'char_lstm_W', 'char_lstm_R', 'char_lstm_B'], ['char_y', 'char_y_h', 'char_y_c'], hidden_size=char_units_fwd, direction='bidirectional'),
            helper.make_node('Transpose', ['char_y_h'], ['char_hidden_t'], perm=[1, 0, 2]),
            helper.make_node('Concat', ['one_i64', 'seq_dim', 'char_out_dim'], ['char_shape'], axis=0),
            helper.make_node('Reshape', ['char_hidden_t', 'char_shape'], ['char_repr']),
        ])
    else:
        raise RuntimeError('BidLSTM models without char input are not supported')

    concat_inputs = ['word_input', 'char_repr']

    if pre.get('return_features'):
        feature_indices = pre.get('feature_preprocessor', {}).get('features_indices') or config.get('features_indices') or []
        inputs.append(helper.make_tensor_value_info('features_input', TensorProto.INT64, [1, 'seq', len(feature_indices)]))
        input_names.append('features_input')
        nodes.extend([
            helper.make_node('Squeeze', ['features_input', 'idx0'], ['feature_tokens']),
            helper.make_node('Gather', ['feature_embeddings', 'feature_tokens'], ['feature_embedded'], axis=0),
            helper.make_node('Transpose', ['feature_embedded'], ['feature_lstm_input'], perm=[1, 0, 2]),
            helper.make_node('LSTM', ['feature_lstm_input', 'feature_lstm_W', 'feature_lstm_R', 'feature_lstm_B'], ['feature_y', 'feature_y_h', 'feature_y_c'], hidden_size=feature_units, direction='bidirectional'),
            helper.make_node('Transpose', ['feature_y_h'], ['feature_hidden_t'], perm=[1, 0, 2]),
            helper.make_node('Concat', ['one_i64', 'seq_dim', 'feature_out_dim'], ['feature_shape'], axis=0),
            helper.make_node('Reshape', ['feature_hidden_t', 'feature_shape'], ['feature_repr']),
        ])
        concat_inputs.append('feature_repr')

    nodes.extend([
        helper.make_node('Concat', concat_inputs, ['main_concat'], axis=2),
        helper.make_node('Transpose', ['main_concat'], ['main_input'], perm=[1, 0, 2]),
        helper.make_node('LSTM', ['main_input', 'main_lstm_W', 'main_lstm_R', 'main_lstm_B'], ['main_y', 'main_y_h', 'main_y_c'], hidden_size=main_units_fwd, direction='bidirectional'),
        helper.make_node('Transpose', ['main_y'], ['main_y_t'], perm=[2, 0, 1, 3]),
        helper.make_node('Concat', ['one_i64', 'seq_dim', 'main_out_dim'], ['main_shape'], axis=0),
        helper.make_node('Reshape', ['main_y_t', 'main_shape'], ['main_repr']),
        helper.make_node('MatMul', ['main_repr', 'hidden_W'], ['hidden_mm']),
        helper.make_node('Add', ['hidden_mm', 'hidden_B'], ['hidden_pre']),
        helper.make_node('Relu', ['hidden_pre'], ['hidden']),
        helper.make_node('MatMul', ['hidden', 'output_W'], ['emissions_mm']),
        helper.make_node('Add', ['emissions_mm', 'output_B'], ['emissions']),
    ])

    graph = helper.make_graph(
        nodes,
        'delft_sequence_tagger',
        inputs,
        [helper.make_tensor_value_info('emissions', TensorProto.FLOAT, [1, 'seq', len(labels)])],
        initializer=initializers,
    )
    model = helper.make_model(graph, opset_imports=[helper.make_opsetid('', 17)])
    onnx.checker.check_model(model)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    onnx.save(model, out_path)

    stem = out_path.stem
    runtime = {
        'family': 'bilstm_chaincrf' if uses_chain else 'bilstm_crf',
        'architecture': architecture,
        'inputNames': input_names,
        'outputNames': ['emissions'],
        'emissionOutputName': 'emissions',
        'numLabels': len(labels),
        'labels': labels,
        'usesCrf': uses_crf,
        'usesChainCrf': uses_chain,
        'maxSequenceLength': int(config.get('max_sequence_length', 1000)),
        'maxCharLength': int(pre.get('max_char_length', config.get('max_char_length', 30))),
        'embeddingDimension': int(config.get('word_embedding_size', 300)),
        'transitionMatrix': transitions.astype(float).tolist(),
        'startTransitions': start.astype(float).tolist(),
        'endTransitions': end.astype(float).tolist(),
    }
    out_path.with_suffix('.runtime.json').write_text(json.dumps(runtime, indent=2))
    out_path.with_suffix('.config.json').write_text(config_path.read_text())
    out_path.with_suffix('.preprocessor.json').write_text(preprocessor_path.read_text())
    out_path.with_suffix('.metadata.json').write_text(json.dumps({
        'labels': labels,
        'templates': [],
        'unary_feature_count': 0,
        'bigram_feature_raw': '',
        'bigram_feature_key': '',
    }, indent=2))


def build_gru_classifier(weights_path: Path, config_path: Path, out_path: Path):
    config = json.loads(config_path.read_text())
    labels = config.get('list_classes', [])
    maxlen = int(config.get('maxlen', 300))

    with h5py.File(weights_path, 'r') as h5:
        dataset_names = list_datasets(h5)
        forward_kernel_names = [name for name in dataset_names if '/forward_gru' in name and name.endswith('/kernel:0')]
        forward_recurrent_names = [name for name in dataset_names if '/forward_gru' in name and name.endswith('/recurrent_kernel:0')]
        forward_bias_names = [name for name in dataset_names if '/forward_gru' in name and name.endswith('/bias:0')]
        backward_kernel_names = [name for name in dataset_names if '/backward_gru' in name and name.endswith('/kernel:0')]
        backward_recurrent_names = [name for name in dataset_names if '/backward_gru' in name and name.endswith('/recurrent_kernel:0')]
        backward_bias_names = [name for name in dataset_names if '/backward_gru' in name and name.endswith('/bias:0')]
        if len(forward_kernel_names) < 2 or len(backward_kernel_names) < 2:
            raise RuntimeError(f'Expected two stacked bidirectional GRU layers in {weights_path}')

        f0k = np.asarray(h5[forward_kernel_names[0]], dtype=np.float32)
        f0r = np.asarray(h5[forward_recurrent_names[0]], dtype=np.float32)
        f0b = np.asarray(h5[forward_bias_names[0]], dtype=np.float32)
        b0k = np.asarray(h5[backward_kernel_names[0]], dtype=np.float32)
        b0r = np.asarray(h5[backward_recurrent_names[0]], dtype=np.float32)
        b0b = np.asarray(h5[backward_bias_names[0]], dtype=np.float32)
        f1k = np.asarray(h5[forward_kernel_names[1]], dtype=np.float32)
        f1r = np.asarray(h5[forward_recurrent_names[1]], dtype=np.float32)
        f1b = np.asarray(h5[forward_bias_names[1]], dtype=np.float32)
        b1k = np.asarray(h5[backward_kernel_names[1]], dtype=np.float32)
        b1r = np.asarray(h5[backward_recurrent_names[1]], dtype=np.float32)
        b1b = np.asarray(h5[backward_bias_names[1]], dtype=np.float32)
        dense_kernel_names = [name for name in dataset_names if name.endswith('/kernel:0') and '/dense' in name]
        dense_bias_names = [name for name in dataset_names if name.endswith('/bias:0') and '/dense' in name]
        d0k = np.asarray(h5[dense_kernel_names[0]], dtype=np.float32)
        d0b = np.asarray(h5[dense_bias_names[0]], dtype=np.float32)
        d1k = np.asarray(h5[dense_kernel_names[-1]], dtype=np.float32)
        d1b = np.asarray(h5[dense_bias_names[-1]], dtype=np.float32)

    def pack_keras_gru(kernel, recurrent_kernel, bias):
        units = recurrent_kernel.shape[0]
        W = kernel.T.reshape(1, 3 * units, kernel.shape[0]).astype(np.float32)
        R = recurrent_kernel.T.reshape(1, 3 * units, units).astype(np.float32)
        if bias.ndim == 2:
            B = np.concatenate([bias[0], bias[1]], axis=0).reshape(1, 6 * units).astype(np.float32)
        else:
            zeros = np.zeros((3 * units,), dtype=np.float32)
            B = np.concatenate([bias, zeros], axis=0).reshape(1, 6 * units).astype(np.float32)
        return units, W, R, B

    units0, f0W, f0R, f0B = pack_keras_gru(f0k, f0r, f0b)
    _, b0W, b0R, b0B = pack_keras_gru(b0k, b0r, b0b)
    units1, f1W, f1R, f1B = pack_keras_gru(f1k, f1r, f1b)
    _, b1W, b1R, b1B = pack_keras_gru(b1k, b1r, b1b)

    initializers = [
        numpy_helper.from_array(np.concatenate([f0W, b0W], axis=0), 'gru0_W'),
        numpy_helper.from_array(np.concatenate([f0R, b0R], axis=0), 'gru0_R'),
        numpy_helper.from_array(np.concatenate([f0B, b0B], axis=0), 'gru0_B'),
        numpy_helper.from_array(np.concatenate([f1W, b1W], axis=0), 'gru1_W'),
        numpy_helper.from_array(np.concatenate([f1R, b1R], axis=0), 'gru1_R'),
        numpy_helper.from_array(np.concatenate([f1B, b1B], axis=0), 'gru1_B'),
        numpy_helper.from_array(d0k.astype(np.float32), 'dense0_W'),
        numpy_helper.from_array(d0b.astype(np.float32), 'dense0_B'),
        numpy_helper.from_array(d1k.astype(np.float32), 'dense1_W'),
        numpy_helper.from_array(d1b.astype(np.float32), 'dense1_B'),
        numpy_helper.from_array(np.array([0, 0, units0 * 2], dtype=np.int64), 'reshape0'),
        numpy_helper.from_array(np.array([0, 0, units1 * 2], dtype=np.int64), 'reshape1'),
    ]

    nodes = [
        helper.make_node('Transpose', ['word_input'], ['x0'], perm=[1, 0, 2]),
        helper.make_node('GRU', ['x0', 'gru0_W', 'gru0_R', 'gru0_B'], ['y0', 'yh0'], hidden_size=units0, direction='bidirectional'),
        helper.make_node('Transpose', ['y0'], ['y0_t'], perm=[2, 0, 1, 3]),
        helper.make_node('Reshape', ['y0_t', 'reshape0'], ['y0_r']),
        helper.make_node('Transpose', ['y0_r'], ['x1'], perm=[1, 0, 2]),
        helper.make_node('GRU', ['x1', 'gru1_W', 'gru1_R', 'gru1_B'], ['y1', 'yh1'], hidden_size=units1, direction='bidirectional'),
        helper.make_node('Transpose', ['y1'], ['y1_t'], perm=[2, 0, 1, 3]),
        helper.make_node('Reshape', ['y1_t', 'reshape1'], ['seq_out']),
        helper.make_node('ReduceMax', ['seq_out'], ['pool_max'], axes=[1], keepdims=0),
        helper.make_node('ReduceMean', ['seq_out'], ['pool_avg'], axes=[1], keepdims=0),
        helper.make_node('Concat', ['pool_max', 'pool_avg'], ['pooled'], axis=1),
        helper.make_node('MatMul', ['pooled', 'dense0_W'], ['dense0_mm']),
        helper.make_node('Add', ['dense0_mm', 'dense0_B'], ['dense0_pre']),
        helper.make_node('Relu', ['dense0_pre'], ['dense0']),
        helper.make_node('MatMul', ['dense0', 'dense1_W'], ['logits_mm']),
        helper.make_node('Add', ['logits_mm', 'dense1_B'], ['logits']),
        helper.make_node('Softmax', ['logits'], ['probabilities'], axis=1),
    ]

    graph = helper.make_graph(
        nodes,
        'gru_classifier',
        [helper.make_tensor_value_info('word_input', TensorProto.FLOAT, ['batch', maxlen, 300])],
        [helper.make_tensor_value_info('probabilities', TensorProto.FLOAT, ['batch', len(labels)])],
        initializer=initializers,
    )
    model = helper.make_model(graph, opset_imports=[helper.make_opsetid('', 17)])
    onnx.checker.check_model(model)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    onnx.save(model, out_path)
    runtime_path = out_path.with_suffix('.runtime.json')
    runtime_path.write_text(json.dumps({
        'family': 'gru',
        'architecture': 'gru',
        'inputNames': ['word_input'],
        'outputNames': ['probabilities'],
        'maxSequenceLength': maxlen,
        'embeddingDimension': 300,
        'numLabels': len(labels),
        'labels': labels,
    }, indent=2))


def main():
    parser = argparse.ArgumentParser(description='Convert DeLFT HDF5 models to ONNX')
    parser.add_argument('weights')
    parser.add_argument('--config', required=True)
    parser.add_argument('--preprocessor')
    parser.add_argument('--out', required=True)
    parser.add_argument('--architecture', default='gru', choices=['gru'])
    args = parser.parse_args()

    build_gru_classifier(Path(args.weights), Path(args.config), Path(args.out))


if __name__ == '__main__':
    main()
