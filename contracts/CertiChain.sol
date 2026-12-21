// SPDX-License-Identifier: MIT
pragma solidity 0.8.20;

contract CertiChain {
    enum Status { Unknown, Active, Revoked }
    enum RevocationReason { None, IssuedInError, Fraud, Superseded }

    struct Issuer {
        string name;
        bool active;
    }

    struct Certificate {
        string cid;
        string issuerName;
        address issuer;
        address student;
        uint64 issuedAt;
        uint64 revokedAt;
        RevocationReason reason;
    }

    address public immutable administrator;
    mapping(address => Issuer) public issuers;
    mapping(bytes32 => Certificate) private certificates;
    mapping(address => bytes32[]) private studentCertificates;

    event IssuerUpdated(address indexed issuer, string name, bool active);
    event CertificateIssued(bytes32 indexed digest, address indexed issuer, address indexed student, string cid);
    event CertificateRevoked(bytes32 indexed digest, address indexed operator, RevocationReason reason);

    constructor(string memory institution) {
        administrator = msg.sender;
        _setIssuer(msg.sender, institution, true);
    }

    function setIssuer(address issuer, string calldata name, bool active) external {
        require(msg.sender == administrator, "Administrator required");
        _setIssuer(issuer, name, active);
    }

    function issueCertificate(bytes32 digest, string calldata cid, address student) external {
        Issuer storage issuer = issuers[msg.sender];
        require(issuer.active, "Issuer not authorized");
        require(student != address(0), "Invalid student");
        require(digest != bytes32(0), "Invalid digest");
        require(certificates[digest].issuer == address(0), "Certificate already registered");
        require(bytes(cid).length >= 32 && bytes(cid).length <= 128, "Invalid CID");
        certificates[digest] = Certificate(cid, issuer.name, msg.sender, student, uint64(block.timestamp), 0, RevocationReason.None);
        studentCertificates[student].push(digest);
        emit CertificateIssued(digest, msg.sender, student, cid);
    }

    function revokeCertificate(bytes32 digest, RevocationReason reason) external {
        Certificate storage certificate = certificates[digest];
        require(certificate.issuer != address(0), "Certificate not found");
        require(msg.sender == administrator || msg.sender == certificate.issuer, "Revocation not authorized");
        require(certificate.revokedAt == 0, "Certificate already revoked");
        require(reason != RevocationReason.None, "Revocation reason required");
        certificate.revokedAt = uint64(block.timestamp);
        certificate.reason = reason;
        emit CertificateRevoked(digest, msg.sender, reason);
    }

    function getCertificate(bytes32 digest) external view returns (Status status, Certificate memory certificate) {
        certificate = certificates[digest];
        if (certificate.issuer == address(0)) return (Status.Unknown, certificate);
        return (certificate.revokedAt == 0 ? Status.Active : Status.Revoked, certificate);
    }

    function getStudentCertificates(address student, uint256 offset, uint256 limit)
        external view returns (bytes32[] memory digests, uint256 total)
    {
        require(limit > 0 && limit <= 50, "Invalid page size");
        bytes32[] storage entries = studentCertificates[student];
        total = entries.length;
        if (offset >= total) return (new bytes32[](0), total);
        uint256 remaining = total - offset;
        uint256 count = limit < remaining ? limit : remaining;
        digests = new bytes32[](count);
        for (uint256 i; i < count; ++i) {
            digests[i] = entries[total - 1 - offset - i];
        }
    }

    function _setIssuer(address issuer, string memory name, bool active) private {
        require(issuer != address(0), "Invalid issuer");
        require(bytes(name).length > 0 && bytes(name).length <= 120, "Invalid institution name");
        issuers[issuer] = Issuer(name, active);
        emit IssuerUpdated(issuer, name, active);
    }
}
